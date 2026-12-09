"""
Проверки шифрования, доступа сервисов и API учётных данных
"""

from base64 import urlsafe_b64encode
from uuid import uuid4

import httpx
import pytest
from sqlalchemy import create_engine, text

from services.common.constant.enums import Service
from services.common.db.config import database_url
from services.credentials.access_policy import ServiceAccess
from services.credentials.cipher import CipherError, SecretCipher
from services.credentials.db.repository import contains_pattern
from services.credentials.main import app
from services.credentials.schema.secret import CreateSecret
from tests.postgres import migrate_service

OLD_KEY = urlsafe_b64encode(b"o" * 32).decode()
NEW_KEY = urlsafe_b64encode(b"n" * 32).decode()
TOKEN = "publications-test-token"
SECRET = "очень-секретное-значение"


def test_cipher_roundtrip_binding_and_rotation():
    """
    Расшифровать значение старым ключом после ротации и не принять чужой UUID
    """
    record_id = uuid4()
    old = SecretCipher.from_setting(f"k0:{OLD_KEY}")
    sealed = old.seal(record_id, SECRET)
    assert sealed.key_id == "k0" and SECRET.encode() not in sealed.ciphertext

    rotated = SecretCipher.from_setting(f"k1:{NEW_KEY}, k0:{OLD_KEY}")
    assert rotated.open(record_id, sealed) == SECRET
    assert rotated.seal(record_id, SECRET).key_id == "k1"
    with pytest.raises(CipherError):
        rotated.open(uuid4(), sealed)
    with pytest.raises(CipherError, match="не настроен"):
        SecretCipher.from_setting(f"k1:{NEW_KEY}").open(record_id, sealed)


@pytest.mark.parametrize(
    "setting",
    ["", "k1", ":abc", f"k1:{urlsafe_b64encode(b'short').decode()}", "k1:###"],
)
def test_cipher_rejects_bad_settings(setting):
    """
    Отклонить пустой список, ключ без id, неверную длину и некорректный base64
    """
    with pytest.raises(ValueError):
        SecretCipher.from_setting(setting)


def test_service_access():
    """
    Найти сервис по токену и проверить список разрешённых
    """
    access = ServiceAccess.from_setting(f"publications:{TOKEN}, development:other")
    assert access.identify(TOKEN) == Service.PUBLICATIONS
    assert access.identify("wrong") is None
    assert access.allows(Service.PUBLICATIONS, ["publications"])
    assert not access.allows(Service.DEVELOPMENT, ["publications"])
    with pytest.raises(ValueError):
        ServiceAccess.from_setting("unknown-service:token")
    with pytest.raises(ValueError):
        ServiceAccess.from_setting("publications")


def test_value_hidden_from_repr():
    """
    Не показывать значение в repr модели запроса
    """
    record = CreateSecret(name="Почта", kind="password", value=SECRET)
    assert SECRET not in repr(record)


def test_search_pattern_escapes_wildcards():
    """
    Экранировать символы шаблона LIKE в строке поиска
    """
    assert contains_pattern("50%_a\\b") == r"%50\%\_a\\b%"


@pytest.fixture(scope="module")
def migrated_postgres():
    """
    Подготовить схему Credentials в тестовой базе
    """
    migrate_service("credentials", "credentials")


@pytest.fixture
async def client(migrated_postgres, monkeypatch):
    """
    Запустить приложение Credentials с тестовыми ключами и токеном
    """
    monkeypatch.setenv("CREDENTIALS_KEYS", f"k1:{NEW_KEY}")
    monkeypatch.setenv("SERVICE_TOKENS", f"publications:{TOKEN}")
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client,
    ):
        yield client


def stored_ciphertext(secret_id: str) -> bytes:
    """
    Прочитать шифротекст записи напрямую из базы
    """
    engine = create_engine(database_url())
    try:
        with engine.connect() as connection:
            return connection.execute(
                text("SELECT ciphertext FROM credentials.secrets WHERE id = :id"),
                {"id": secret_id},
            ).scalar_one()
    finally:
        engine.dispose()


@pytest.mark.anyio
async def test_credentials_api(client):
    """
    Сохранить запись, скрыть значение в списках, раскрыть, заменить и удалить
    """
    key = f"publications.test-{uuid4()}"
    created = await client.post(
        "/credentials",
        json={
            "name": "Ключ OpenAI",
            "kind": "api_key",
            "value": SECRET,
            "key": key,
            "allowed_services": ["publications"],
        },
    )
    assert created.status_code == 201
    secret_id = created.json()["id"]
    url = f"/credentials/{secret_id}"
    try:
        assert SECRET.encode() not in stored_ciphertext(secret_id)
        metadata = await client.get(url)
        assert metadata.status_code == 200 and SECRET not in metadata.text
        listed = await client.get("/credentials", params={"search": "openai"})
        assert secret_id in {item["id_"] for item in listed.json()["items"]}
        assert SECRET not in listed.text

        revealed = await client.post(f"{url}/reveal")
        assert revealed.json() == {"value": SECRET}
        assert revealed.headers["cache-control"] == "no-store"

        assert (await client.patch(url, json={"value": "новое"})).status_code == 200
        assert (await client.post(f"{url}/reveal")).json() == {"value": "новое"}
        assert (await client.patch(url, json={"value": ""})).status_code == 422
        assert (await client.patch(url, json={"name": None})).status_code == 422

        duplicate = await client.post(
            "/credentials", json={"name": "Дубль", "kind": "token", "value": "x", "key": key}
        )
        assert duplicate.status_code == 409

        internal = f"/internal/secrets/{key}"
        assert (await client.get(internal)).status_code == 401
        bad = {"Authorization": "Bearer wrong"}
        assert (await client.get(internal, headers=bad)).status_code == 401
        auth = {"Authorization": f"Bearer {TOKEN}"}
        assert (await client.get(internal, headers=auth)).json() == {"value": "новое"}
        assert (await client.get(f"{internal}-missing", headers=auth)).status_code == 404

        assert (await client.patch(url, json={"allowed_services": []})).status_code == 200
        assert (await client.get(internal, headers=auth)).status_code == 403
    finally:
        deleted = await client.post("/credentials/bulk-delete", json=[secret_id])
    assert deleted.json() == {"deleted": 1}
    assert (await client.post(f"{url}/reveal")).status_code == 404
