"""
Проверки шифрования, доступа сервисов и API учётных данных
"""

import json
import logging
from base64 import b64decode, urlsafe_b64encode
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import httpx
import pytest
from pydantic import ValidationError
from sqlalchemy import create_engine, text

from services.common.constant.enums import Service
from services.common.db.config import database_url
from services.common.db.errors import DATABASE_UNAVAILABLE
from services.common.db.search import contains_pattern
from services.common.monitoring.schema import LogLevel, LogQuery
from services.credentials.access_journal import PRUNE_INTERVAL_SECONDS, AccessJournal, AccessRecord
from services.credentials.access_policy import GATEWAY_SERVICE, ServiceAccess
from services.credentials.cipher import CipherError, ReloadingCipher, SecretCipher
from services.credentials.enums import AccessAction, AccessOutcome
from services.credentials.main import app
from services.credentials.schema.secret import CreateSecret
from services.credentials.transfer import TransferFileError, open_export, seal_export
from tests.postgres import migrate_service

OLD_KEY = urlsafe_b64encode(b"o" * 32).decode()
NEW_KEY = urlsafe_b64encode(b"n" * 32).decode()
TOKEN = "publications-test-token"
GATEWAY_TOKEN = "gateway-test-token"
GATEWAY_AUTH = {"Authorization": f"Bearer {GATEWAY_TOKEN}"}
# Пустой заголовок заменяет токен Gateway, который клиент отправляет по умолчанию
NO_TOKEN = {"Authorization": ""}
SECRET = "очень-секретное-значение"
PASSPHRASE = "пароль-выгрузки-2026"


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


def test_reloading_cipher_picks_up_keys_added_after_start():
    """
    Значение, зашифрованное ключом, который дописан в файл после запуска, расшифровывается

    Так записи из архива другого стенда читаются сразу после импорта. Испорченный файл
    ключей не ломает уже загруженные ключи.
    """
    record_id = uuid4()
    sealed = SecretCipher.from_setting(f"k0:{OLD_KEY}").seal(record_id, SECRET)
    settings = [f"k1:{NEW_KEY}", "испорчено", f"k1:{NEW_KEY},k0:{OLD_KEY}"]
    cipher = ReloadingCipher(lambda: SecretCipher.from_setting(settings[0]))

    settings.pop(0)
    with pytest.raises(CipherError, match="не настроен"):
        cipher.open(record_id, sealed)
    settings.pop(0)

    assert cipher.open(record_id, sealed) == SECRET
    assert cipher.seal(record_id, SECRET).key_id == "k1"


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
        ServiceAccess.from_setting("publications")


def test_service_access_accepts_new_consumer():
    """
    Новый потребитель из SERVICE_TOKENS узнаётся по имени без правки общего перечисления
    """
    access = ServiceAccess.from_setting("garden:token")

    assert access.identify("token") == "garden"
    assert access.allows("garden", ["garden"])
    assert not access.reads_env_sets("garden")


def test_value_hidden_from_repr():
    """
    Не показывать значение в repr модели запроса
    """
    record = CreateSecret(name="Почта", kind="password", value=SECRET)
    assert SECRET not in repr(record)


@pytest.mark.parametrize(
    ("record", "error"),
    [
        ({"kind": "password"}, "value_required"),
        ({"kind": "link", "url": "https://example.com", "value": "x"}, "value_forbidden"),
        ({"kind": "link"}, "url_required"),
        ({"kind": "link", "url": "  "}, "url_required"),
    ],
)
def test_create_checks_value_against_kind(record, error):
    """
    Требовать значение у видов с секретом, а у ссылки — адрес без значения
    """
    with pytest.raises(ValidationError) as caught:
        CreateSecret.model_validate({"name": "Запись", **record})
    assert caught.value.errors()[0]["type"] == error


def test_link_is_created_without_value():
    """
    Создать ссылку из названия и адреса
    """
    link = CreateSecret(name="Документация", kind="link", url="https://example.com")
    assert link.value is None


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
    Запустить приложение Credentials с тестовыми ключами и токенами

    Клиент по умолчанию ходит с токеном Gateway, как пользовательские запросы стенда.
    """
    monkeypatch.setenv("CREDENTIALS_KEYS", f"k1:{NEW_KEY}")
    monkeypatch.setenv("SERVICE_TOKENS", f"publications:{TOKEN},gateway:{GATEWAY_TOKEN}")
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test", headers=GATEWAY_AUTH
        ) as client,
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
        assert (await client.get(internal, headers=NO_TOKEN)).status_code == 401
        # Токен Gateway открывает пользовательские маршруты, но не выдачу сервисам
        assert (await client.get(internal)).status_code == 403
        bad = {"Authorization": "Bearer wrong"}
        assert (await client.get(internal, headers=bad)).status_code == 401
        auth = {"Authorization": f"Bearer {TOKEN}"}
        assert (await client.get(internal, headers=auth)).json() == {
            "value": "новое",
            "username": None,
            "fields": {},
        }
        assert (await client.get(f"{internal}-missing", headers=auth)).status_code == 404

        assert (await client.patch(url, json={"allowed_services": []})).status_code == 200
        assert (await client.get(internal, headers=auth)).status_code == 403
    finally:
        deleted = await client.post("/credentials/bulk-delete", json=[secret_id])
    assert deleted.json() == {"deleted": 1}
    assert (await client.post(f"{url}/reveal")).status_code == 404


@pytest.fixture
async def cleanup(client):
    """
    Собрать идентификаторы созданных записей и удалить их после теста
    """
    created: list[str] = []
    yield created
    if created:
        await client.post("/credentials/bulk-delete", json=created)


async def ids_by_name(client, group: str) -> dict[str, str]:
    """
    Идентификаторы записей группы по названию
    """
    listed = await client.get("/credentials", params={"group": group, "limit": 100})
    return {item["name"]: item["id_"] for item in listed.json()["items"]}


@pytest.mark.anyio
async def test_groups_source_and_group_filter(client, cleanup):
    """
    Сохранить группу и источник, отобрать записи группы и посчитать группы
    """
    group = f"Битрикс24 {uuid4().hex[:8]}"
    for name in ("Портал", "Вебхук"):
        created = await client.post(
            "/credentials",
            json={
                "name": name,
                "kind": "token",
                "value": "x",
                "group": f"  {group}  ",
                "source": "Выдал администратор портала",
            },
        )
        cleanup.append(created.json()["id"])

    secret = (await client.get(f"/credentials/{cleanup[0]}")).json()
    assert secret["group"] == group and secret["source"] == "Выдал администратор портала"
    assert set(await ids_by_name(client, group)) == {"Портал", "Вебхук"}
    found = await client.get("/credentials", params={"search": "администратор портала"})
    assert set(cleanup) <= {item["id_"] for item in found.json()["items"]}
    groups = (await client.get("/credentials/groups")).json()
    assert {"name": group, "count": 2} in groups
    assert all(item["name"] for item in groups)

    assert (
        await client.patch(f"/credentials/{cleanup[0]}", json={"group": None})
    ).status_code == 200
    assert set(await ids_by_name(client, group)) == {"Вебхук"}
    assert (
        await client.post(
            "/credentials", json={"name": "a", "kind": "note", "value": "v", "group": " "}
        )
    ).status_code == 422


@pytest.mark.anyio
async def test_export_and_import_roundtrip(client, cleanup):
    """
    Выгрузить записи со значениями, загрузить их обратно с заменой совпавших
    """
    group = f"Импорт {uuid4().hex[:8]}"
    key = f"import.test-{uuid4().hex[:8]}"
    first = {
        "format": "octopus.credentials",
        "version": 1,
        "items": [
            {
                "name": "Почта",
                "kind": "password",
                "value": "старый",
                "group": group,
                "username": "me",
            },
            {
                "name": "API",
                "kind": "api_key",
                "value": "k-1",
                "group": group,
                "key": key,
                "allowed_services": ["publications"],
                "source": "Кабинет OpenAI",
            },
        ],
    }
    imported = await client.post("/credentials/import", json=first)
    assert imported.json() == {"created": 2, "updated": 0}
    ids = await ids_by_name(client, group)
    cleanup.extend(ids.values())

    exported = await client.get("/credentials/export")
    assert exported.headers["cache-control"] == "no-store"
    body = exported.json()
    assert body["format"] == "octopus.credentials" and body["version"] == 1
    mine = {item["name"]: item for item in body["items"] if item["group"] == group}
    assert mine["Почта"]["value"] == "старый" and mine["Почта"]["username"] == "me"
    assert mine["API"] | {"value": "k-1"} == mine["API"]
    assert mine["API"]["source"] == "Кабинет OpenAI" and mine["API"]["key"] == key

    mine["Почта"]["value"] = "новый"
    mine["API"]["value"] = "k-2"
    mine["API"]["name"] = "API OpenAI"
    again = await client.post("/credentials/import", json={**body, "items": list(mine.values())})
    assert again.json() == {"created": 0, "updated": 2}
    assert await ids_by_name(client, group) == {"Почта": ids["Почта"], "API OpenAI": ids["API"]}
    assert (await client.post(f"/credentials/{ids['Почта']}/reveal")).json() == {"value": "новый"}
    assert (await client.post(f"/credentials/{ids['API']}/reveal")).json() == {"value": "k-2"}


@pytest.mark.anyio
async def test_import_rejects_bad_files_without_changes(client, cleanup):
    """
    Отклонить чужой формат и повтор ключа, а ошибочный файл не сохранить частично
    """
    group = f"Ошибки {uuid4().hex[:8]}"
    item = {"name": "A", "kind": "note", "value": "v", "group": group}
    assert (
        await client.post(
            "/credentials/import", json={"format": "other", "version": 1, "items": [item]}
        )
    ).status_code == 422
    twice = {**item, "key": f"dup.{uuid4().hex[:8]}"}
    repeated = await client.post(
        "/credentials/import",
        json={"format": "octopus.credentials", "version": 1, "items": [twice, twice]},
    )
    assert repeated.status_code == 422 and "повторяется" in repeated.text

    existing_key = f"taken.{uuid4().hex[:8]}"
    created = await client.post(
        "/credentials", json={"name": "Занят", "kind": "token", "value": "v", "key": existing_key}
    )
    cleanup.append(created.json()["id"])
    conflict = await client.post(
        "/credentials/import",
        json={
            "format": "octopus.credentials",
            "version": 1,
            "items": [item, {**item, "name": "B", "key": existing_key.upper()}],
        },
    )
    assert conflict.status_code == 422
    assert await ids_by_name(client, group) == {}


@pytest.mark.anyio
async def test_kinds_with_fields_reach_search_export_and_services(client, cleanup):
    """
    Сохранить сервер с открытыми полями, найти по полю и выдать поля сервису и экспорту
    """
    host = f"10.{uuid4().int % 250}.0.7"
    key = f"server.test-{uuid4().hex[:8]}"
    fields = [
        {"name": "Строка подключения", "value": f"ssh -p 2763 admin@{host}"},
        {"name": "Порт", "value": "2763"},
    ]
    created = await client.post(
        "/credentials",
        json={
            "name": "Боевой сервер",
            "kind": "server",
            "value": "root-pass",
            "username": "admin",
            "fields": fields,
            "key": key,
            "allowed_services": ["publications"],
        },
    )
    assert created.status_code == 201
    cleanup.append(created.json()["id"])

    secret = (await client.get(f"/credentials/{cleanup[0]}")).json()
    assert secret["kind"] == "server" and secret["fields"] == fields
    found = await client.get("/credentials", params={"search": host})
    assert [item["id_"] for item in found.json()["items"]] == cleanup

    auth = {"Authorization": f"Bearer {TOKEN}"}
    served = (await client.get(f"/internal/secrets/{key}", headers=auth)).json()
    assert served == {
        "value": "root-pass",
        "username": "admin",
        "fields": {"Строка подключения": f"ssh -p 2763 admin@{host}", "Порт": "2763"},
    }
    exported = (await client.get("/credentials/export")).json()["items"]
    assert next(item for item in exported if item["key"] == key)["fields"] == fields

    too_many = [{"name": f"f{index}", "value": "v"} for index in range(51)]
    assert (
        await client.patch(f"/credentials/{cleanup[0]}", json={"fields": too_many})
    ).status_code == 422
    assert (
        await client.patch(f"/credentials/{cleanup[0]}", json={"fields": []})
    ).status_code == 200
    assert (await client.get(f"/credentials/{cleanup[0]}")).json()["fields"] == []


@pytest.mark.anyio
async def test_import_keeps_same_named_records_apart(client, cleanup):
    """
    Одноимённые записи без ключа после выгрузки и загрузки сохраняют свои значения
    """
    group = f"Дубли {uuid4().hex[:8]}"
    for value in ("первый", "второй"):
        created = await client.post(
            "/credentials",
            json={"name": "Почта", "kind": "password", "value": value, "group": group},
        )
        cleanup.append(created.json()["id"])

    exported = (await client.get("/credentials/export")).json()
    own = [item for item in exported["items"] if item["group"] == group]
    imported = await client.post("/credentials/import", json={**exported, "items": own})
    assert imported.json() == {"created": 0, "updated": 2}

    values = [
        (await client.post(f"/credentials/{secret_id}/reveal")).json()["value"]
        for secret_id in cleanup
    ]
    assert values == ["первый", "второй"]

    # Третья одноимённая строка в файле создаёт новую запись, а не перезаписывает прежние
    third = {**own[0], "value": "третий"}
    again = await client.post("/credentials/import", json={**exported, "items": [*own, third]})
    assert again.json() == {"created": 1, "updated": 2}
    listed = await client.get("/credentials", params={"group": group})
    cleanup.extend(item["id_"] for item in listed.json()["items"] if item["id_"] not in cleanup)
    assert len(cleanup) == 3


@pytest.mark.anyio
async def test_fields_search_ignores_json_keys_and_names_are_unique(client, cleanup):
    """
    Поиск по доп. полям не находит служебные слова JSON, а повтор названия поля отклоняется
    """
    marker = uuid4().hex[:10]
    created = await client.post(
        "/credentials",
        json={
            "name": "Поля",
            "kind": "custom",
            "value": "v",
            "fields": [{"name": f"Модель {marker}", "value": f"gpt-{marker}"}],
        },
    )
    cleanup.append(created.json()["id"])

    async def found(search: str) -> bool:
        listed = await client.get("/credentials", params={"search": search})
        return cleanup[0] in {item["id_"] for item in listed.json()["items"]}

    assert await found(f"gpt-{marker}") and await found(f"Модель {marker}")
    assert not await found(f'value": "gpt-{marker}')

    repeated = [{"name": "Хост", "value": "a"}, {"name": "Хост", "value": "b"}]
    response = await client.patch(f"/credentials/{cleanup[0]}", json={"fields": repeated})
    assert response.status_code == 422
    assert "Название доп. поля повторяется: Хост" in response.text
    assert "Value error" not in response.text


@pytest.mark.anyio
async def test_link_lives_without_value(client, cleanup):
    """
    Хранить ссылку без значения, стирать значение при переводе в ссылку и требовать
    его при переводе обратно
    """
    group = f"Ссылки {uuid4().hex[:8]}"
    url = "https://wiki.example.com/start"
    created = await client.post(
        "/credentials", json={"name": "Вики", "kind": "link", "url": url, "group": group}
    )
    assert created.status_code == 201
    link_id = created.json()["id"]
    cleanup.append(link_id)
    link_url = f"/credentials/{link_id}"
    secret = (await client.get(link_url)).json()
    assert secret["kind"] == "link" and secret["url"] == url
    assert (await client.patch(link_url, json={"value": "x"})).status_code == 422
    assert (await client.patch(link_url, json={"url": None})).status_code == 422
    to_password = await client.patch(link_url, json={"kind": "password"})
    assert to_password.status_code == 422 and "нужно значение" in to_password.text
    assert (await client.patch(link_url, json={"name": "Вики команды"})).status_code == 200

    password = await client.post(
        "/credentials",
        json={"name": "Почта", "kind": "password", "value": SECRET, "url": url, "group": group},
    )
    password_id = password.json()["id"]
    cleanup.append(password_id)
    password_url = f"/credentials/{password_id}"
    key = f"link.test-{uuid4().hex[:8]}"
    shared = {"key": key, "allowed_services": ["publications"]}
    assert (await client.patch(password_url, json=shared)).status_code == 200
    internal = f"/internal/secrets/{key}"
    auth = {"Authorization": f"Bearer {TOKEN}"}
    assert (await client.get(internal, headers=auth)).json()["value"] == SECRET
    assert (await client.patch(password_url, json={"kind": "link"})).status_code == 200
    assert (await client.post(f"{password_url}/reveal")).json() == {"value": ""}
    assert (await client.get(internal, headers=auth)).status_code == 404
    restored = await client.patch(password_url, json={"kind": "password", "value": "новый"})
    assert restored.status_code == 200
    assert (await client.post(f"{password_url}/reveal")).json() == {"value": "новый"}

    exported = (await client.get("/credentials/export")).json()
    mine = {item["name"]: item for item in exported["items"] if item["group"] == group}
    assert mine["Вики команды"]["value"] is None and mine["Почта"]["value"] == "новый"
    again = await client.post("/credentials/import", json=exported | {"items": list(mine.values())})
    assert again.json() == {"created": 0, "updated": 2}


def test_gateway_token_opens_only_user_routes():
    """
    Токен Gateway узнаётся по имени, но значения через /internal ему не выдаются
    """
    access = ServiceAccess.from_setting(f"gateway:{GATEWAY_TOKEN},publications:{TOKEN}")

    assert access.is_gateway(access.identify(GATEWAY_TOKEN))
    assert not access.is_gateway(access.identify(TOKEN))
    assert not access.allows(GATEWAY_SERVICE, [GATEWAY_SERVICE])
    assert not access.reads_env_sets(GATEWAY_SERVICE)


def test_encrypted_export_roundtrip_and_wrong_passphrase():
    """
    Файл экспорта шифруется паролем, открывается тем же паролем и не открывается другим
    """
    content = b'{"format": "octopus.credentials"}'
    sealed = seal_export(content, PASSPHRASE)

    assert content not in b64decode(sealed)
    assert open_export(sealed, PASSPHRASE) == content
    with pytest.raises(TransferFileError, match="Пароль не подходит"):
        open_export(sealed, "другой-пароль-длинный")
    with pytest.raises(TransferFileError, match="повреждён"):
        open_export(sealed[:-8], PASSPHRASE)
    with pytest.raises(TransferFileError, match="повреждён"):
        open_export("не base64", PASSPHRASE)


class MemoryEvents:
    """
    Хранилище событий журнала выдачи в памяти
    """

    def __init__(self) -> None:
        """
        Пустой список событий и моментов очистки
        """
        self.events: list[AccessRecord] = []
        self.pruned: list[datetime] = []

    async def add(self, event: AccessRecord) -> None:
        """
        Запомнить событие
        """
        self.events.append(event)

    async def prune(self, before: datetime) -> int:
        """
        Запомнить момент очистки
        """
        self.pruned.append(before)
        return 0


class MemoryTransactions:
    """
    Движок транзакций без базы: сессией служит хранилище событий
    """

    def __init__(self, events: MemoryEvents) -> None:
        """
        Запомнить хранилище
        """
        self._events = events

    @asynccontextmanager
    async def transaction(self):
        """
        Выдать хранилище как сессию
        """
        yield self._events


@pytest.mark.anyio
async def test_access_journal_prunes_old_events_once_per_interval():
    """
    Журнал сохраняет каждое событие, а устаревшие удаляет не чаще раза в интервал
    """
    events = MemoryEvents()
    now = [0.0]
    journal = AccessJournal(
        MemoryTransactions(events), lambda store: store, timedelta(days=30), lambda: now[0]
    )
    event = AccessRecord(AccessAction.REVEAL, AccessOutcome.GRANTED, GATEWAY_SERVICE, uuid4())

    await journal.record(event)
    await journal.record(event)
    now[0] = float(PRUNE_INTERVAL_SECONDS)
    await journal.record(event)

    assert events.events == [event] * 3
    assert len(events.pruned) == 2
    assert datetime.now(UTC) - events.pruned[-1] >= timedelta(days=30)


@pytest.mark.anyio
@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("GET", "/credentials"),
        ("POST", "/credentials"),
        ("GET", f"/credentials/{uuid4()}"),
        ("POST", f"/credentials/{uuid4()}/reveal"),
        ("GET", "/credentials/groups"),
        ("GET", "/credentials/export"),
        ("POST", "/credentials/export/encrypted"),
        ("POST", "/credentials/import"),
        ("POST", "/credentials/import/encrypted"),
        ("POST", "/credentials/bulk-delete"),
        ("GET", "/credentials/env-sets"),
        ("POST", f"/credentials/env-sets/{uuid4()}/reveal"),
    ],
)
async def test_user_routes_accept_only_gateway_token(client, method, path):
    """
    Пользовательские маршруты без токена отвечают 401, с токеном другого сервиса — 403
    """
    anonymous = await client.request(method, path, headers=NO_TOKEN)
    assert anonymous.status_code == 401
    assert anonymous.headers["www-authenticate"] == "Bearer"
    neighbour = await client.request(method, path, headers={"Authorization": f"Bearer {TOKEN}"})
    assert neighbour.status_code == 403


@pytest.mark.anyio
async def test_health_and_monitoring_stay_open(client):
    """
    Проверки состояния и журнал запросов доступны без токена
    """
    for path in ("/health", "/monitoring", "/monitoring/log"):
        assert (await client.get(path, headers=NO_TOKEN)).status_code == 200


@pytest.mark.anyio
async def test_encrypted_export_and_import(client, cleanup):
    """
    Выгрузить записи файлом под паролем и загрузить его обратно; без пароля файл не читается
    """
    group = f"Шифр {uuid4().hex[:8]}"
    created = await client.post(
        "/credentials", json={"name": "Почта", "kind": "password", "value": SECRET, "group": group}
    )
    cleanup.append(created.json()["id"])

    short = await client.post("/credentials/export/encrypted", json={"passphrase": "коротко"})
    assert short.status_code == 422
    exported = await client.post("/credentials/export/encrypted", json={"passphrase": PASSPHRASE})
    assert exported.status_code == 200, exported.text
    assert exported.headers["cache-control"] == "no-store"
    file = exported.json()
    assert file["format"] == "octopus.credentials.encrypted" and file["version"] == 1
    assert SECRET not in exported.text

    wrong = await client.post(
        "/credentials/import/encrypted", json={"passphrase": "чужой-пароль-12", "file": file}
    )
    assert wrong.status_code == 422 and "Пароль не подходит" in wrong.text
    imported = await client.post(
        "/credentials/import/encrypted", json={"passphrase": PASSPHRASE, "file": file}
    )
    assert imported.status_code == 200, imported.text
    assert imported.json()["created"] == 0 and imported.json()["updated"] >= 1
    assert (await client.post(f"/credentials/{cleanup[0]}/reveal")).json() == {"value": SECRET}


@pytest.mark.anyio
async def test_encrypted_import_hides_values_in_errors(client):
    """
    Ошибка проверки расшифрованного файла не возвращает значения из него
    """
    broken = {"format": "octopus.credentials", "version": 1, "items": [{"value": SECRET}]}
    data = seal_export(json.dumps(broken).encode(), PASSPHRASE)
    response = await client.post(
        "/credentials/import/encrypted",
        json={
            "passphrase": PASSPHRASE,
            "file": {"format": "octopus.credentials.encrypted", "version": 1, "data": data},
        },
    )
    assert response.status_code == 422
    assert SECRET not in response.text


def access_events(record_id: str) -> list[tuple[str, str, str]]:
    """
    События журнала выдачи по записи напрямую из базы: вид, итог и сервис
    """
    engine = create_engine(database_url())
    try:
        with engine.connect() as connection:
            rows = connection.execute(
                text(
                    "SELECT action, outcome, caller FROM credentials.access_events"
                    " WHERE record_id = :id ORDER BY id"
                ),
                {"id": record_id},
            ).all()
    finally:
        engine.dispose()
    return [tuple(row) for row in rows]


@pytest.mark.anyio
async def test_access_journal_persists_grants_and_refusals(client, cleanup):
    """
    Раскрытие, выдача сервису и отказ сервису попадают в журнал выдачи без значений
    """
    key = f"journal.test-{uuid4().hex[:8]}"
    created = await client.post(
        "/credentials",
        json={
            "name": "Журнал",
            "kind": "token",
            "value": SECRET,
            "key": key,
            "allowed_services": ["publications"],
        },
    )
    secret_id = created.json()["id"]
    cleanup.append(secret_id)
    auth = {"Authorization": f"Bearer {TOKEN}"}

    assert (await client.post(f"/credentials/{secret_id}/reveal")).status_code == 200
    assert (await client.get(f"/internal/secrets/{key}", headers=auth)).status_code == 200
    assert (await client.get(f"/internal/secrets/{key}")).status_code == 403

    assert access_events(secret_id) == [
        ("reveal", "granted", "gateway"),
        ("service_value", "granted", "publications"),
        ("service_value", "denied", "gateway"),
    ]


@pytest.mark.anyio
async def test_unreachable_database_is_temporary_unavailability(monkeypatch, caplog):
    """
    Пока Postgres перезапускается, Credentials отвечает 503 и пишет предупреждение, а не
    ошибку с трассировкой: сервисы берут значение из окружения и повторяют запрос позже
    """
    monkeypatch.setenv("CREDENTIALS_KEYS", f"k1:{NEW_KEY}")
    monkeypatch.setenv("SERVICE_TOKENS", f"publications:{TOKEN},gateway:{GATEWAY_TOKEN}")
    # Имя, которое не разрешается: как контейнер postgres, пока его пересоздают
    for name, value in {
        "DB_HOST": "postgres.invalid",
        "DB_NAME": "octopus",
        "DB_USER": "octopus",
        "DB_PASSWORD": "octopus",
    }.items():
        monkeypatch.setenv(name, value)
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client,
    ):
        with caplog.at_level(logging.WARNING):
            answer = await client.get(
                "/internal/secrets/telegram.bot_token",
                headers={"Authorization": f"Bearer {TOKEN}"},
            )
        journal = app.state.journal_monitor.entries(LogQuery(level=LogLevel.ERROR))
    assert (answer.status_code, answer.json()) == (503, {"detail": DATABASE_UNAVAILABLE})
    assert journal == []
    assert not [record for record in caplog.records if record.levelno >= logging.ERROR]
