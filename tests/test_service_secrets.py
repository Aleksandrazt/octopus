"""
Проверки чтения записей Credentials сервисами-потребителями
"""

import json
from http import HTTPStatus

import httpx
import pytest

from services.common.errors import (
    IntegrationError,
    IntegrationNotConfigured,
    IntegrationNotFound,
    IntegrationRejected,
    IntegrationTimeout,
    IntegrationUnavailable,
    integration_error_handler,
    integration_error_response,
)
from services.common.secrets import (
    ChainedSecrets,
    CredentialsSecrets,
    EnvSecrets,
    SecretSourceTimeout,
    SecretSourceUnavailable,
    ServiceRecord,
    credentials_or_env,
)

BASE_URL = "http://credentials.test"
TOKEN = "service-token"


def credentials(handler) -> tuple[httpx.AsyncClient, CredentialsSecrets]:
    """
    Клиент Credentials поверх подменённого транспорта
    """
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    return client, CredentialsSecrets(client, BASE_URL, TOKEN)


@pytest.mark.anyio
async def test_record_returns_value_login_and_fields():
    """
    Отдать значение, логин и открытые поля записи, запросив её по токену сервиса
    """
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        """
        Ответить записью «Логин и пароль»
        """
        seen.append(request)
        body = {"value": "abcd", "username": "me@icloud.test", "fields": {"Сайт": "icloud"}}
        return httpx.Response(200, json=body)

    client, secrets = credentials(handler)
    async with client:
        record = await secrets.record("appleid")
        value = await secrets.get("appleid")
    assert record == ServiceRecord("abcd", "me@icloud.test", {"Сайт": "icloud"})
    assert value == "abcd"
    assert str(seen[0].url) == f"{BASE_URL}/internal/secrets/appleid"
    assert seen[0].headers["authorization"] == f"Bearer {TOKEN}"


@pytest.mark.anyio
async def test_record_without_login_in_older_answer():
    """
    Принять ответ без логина и полей как запись только со значением
    """
    client, secrets = credentials(lambda request: httpx.Response(200, json={"value": "x"}))
    async with client:
        assert await secrets.record("key") == ServiceRecord("x")


@pytest.mark.anyio
async def test_record_missing_or_not_configured():
    """
    Нет записи или не настроен токен — секрета нет, без ошибки
    """
    client, secrets = credentials(lambda request: httpx.Response(404))
    async with client:
        assert await secrets.record("key") is None
        assert await CredentialsSecrets(client, BASE_URL, "").record("key") is None


@pytest.mark.anyio
@pytest.mark.parametrize("status", [401, 403, 409])
async def test_record_refused_or_failed(status):
    """
    Отказ в доступе и ошибка запроса к Credentials — сбой интеграции
    """
    client, secrets = credentials(lambda request: httpx.Response(status))
    async with client:
        with pytest.raises(IntegrationError):
            await secrets.record("key")


def unreachable(request: httpx.Request) -> httpx.Response:
    """
    Credentials лежит: соединение не устанавливается
    """
    raise httpx.ConnectError("connection refused", request=request)


@pytest.mark.anyio
async def test_chain_falls_back_when_credentials_is_down(monkeypatch):
    """
    Недоступный Credentials не мешает взять значение из запасного источника окружения
    """
    monkeypatch.setenv("BITRIX_WEBHOOK_URL", "https://example.test/rest/1/token/")
    client, secrets = credentials(unreachable)
    chain = ChainedSecrets([secrets, EnvSecrets({"bitrix.webhook_url": "BITRIX_WEBHOOK_URL"})])
    async with client:
        assert await chain.get("bitrix.webhook_url") == "https://example.test/rest/1/token/"


@pytest.mark.anyio
async def test_chain_reports_unavailability_without_fallback_value(monkeypatch):
    """
    Если запасного значения нет, цепочка сообщает о недоступности, а не об отсутствии записи
    """
    monkeypatch.delenv("BITRIX_WEBHOOK_URL", raising=False)
    client, secrets = credentials(unreachable)
    chain = ChainedSecrets([secrets, EnvSecrets({"bitrix.webhook_url": "BITRIX_WEBHOOK_URL"})])
    async with client:
        with pytest.raises(SecretSourceUnavailable):
            await chain.get("bitrix.webhook_url")


def slow(request: httpx.Request) -> httpx.Response:
    """
    Credentials не успевает ответить
    """
    raise httpx.ReadTimeout("timed out", request=request)


@pytest.mark.anyio
async def test_chain_falls_back_when_credentials_is_slow(monkeypatch):
    """
    Истёкшее ожидание Credentials тоже передаёт ход запасному источнику
    """
    monkeypatch.setenv("BITRIX_WEBHOOK_URL", "https://example.test/rest/1/token/")
    client, secrets = credentials(slow)
    chain = ChainedSecrets([secrets, EnvSecrets({"bitrix.webhook_url": "BITRIX_WEBHOOK_URL"})])
    async with client:
        assert await chain.get("bitrix.webhook_url") == "https://example.test/rest/1/token/"
        monkeypatch.delenv("BITRIX_WEBHOOK_URL")
        with pytest.raises(SecretSourceTimeout):
            await chain.get("bitrix.webhook_url")


@pytest.mark.anyio
@pytest.mark.parametrize("status", [500, 502, 503])
async def test_credentials_server_error_is_unavailability(monkeypatch, status):
    """
    Credentials отвечает 5xx, пока ждёт Postgres: это недоступность, и цепочка берёт
    значение из окружения, а без него сообщает недоступность
    """
    monkeypatch.setenv("BITRIX_WEBHOOK_URL", "https://example.test/rest/1/token/")
    client, secrets = credentials(lambda request: httpx.Response(status))
    chain = ChainedSecrets([secrets, EnvSecrets({"bitrix.webhook_url": "BITRIX_WEBHOOK_URL"})])
    async with client:
        with pytest.raises(SecretSourceUnavailable):
            await secrets.record("key")
        assert await chain.get("bitrix.webhook_url") == "https://example.test/rest/1/token/"
        monkeypatch.delenv("BITRIX_WEBHOOK_URL")
        with pytest.raises(SecretSourceUnavailable):
            await chain.get("bitrix.webhook_url")


@pytest.mark.anyio
async def test_refused_secret_is_not_skipped_by_chain(monkeypatch):
    """
    Отказ Credentials выдать секрет — ошибка настройки, запасной источник её не скрывает
    """
    monkeypatch.setenv("BITRIX_WEBHOOK_URL", "https://example.test/rest/1/token/")
    client, secrets = credentials(lambda request: httpx.Response(403))
    chain = ChainedSecrets([secrets, EnvSecrets({"bitrix.webhook_url": "BITRIX_WEBHOOK_URL"})])
    async with client:
        with pytest.raises(IntegrationNotConfigured):
            await chain.get("bitrix.webhook_url")


class ServiceSpecific(IntegrationNotConfigured):
    """
    Ошибка, статус которой сервис задаёт сам
    """


@pytest.mark.anyio
@pytest.mark.parametrize(
    ("error", "status"),
    [
        (IntegrationError("сбой"), HTTPStatus.BAD_GATEWAY),
        (IntegrationUnavailable("сбой"), HTTPStatus.SERVICE_UNAVAILABLE),
        (IntegrationTimeout("сбой"), HTTPStatus.GATEWAY_TIMEOUT),
        (IntegrationRejected("сбой"), HTTPStatus.BAD_GATEWAY),
        (IntegrationNotFound("сбой"), HTTPStatus.NOT_FOUND),
        (IntegrationNotConfigured("сбой"), HTTPStatus.SERVICE_UNAVAILABLE),
        (SecretSourceUnavailable("сбой"), HTTPStatus.SERVICE_UNAVAILABLE),
        (SecretSourceTimeout("сбой"), HTTPStatus.GATEWAY_TIMEOUT),
        (ServiceSpecific("сбой"), HTTPStatus.SERVICE_UNAVAILABLE),
    ],
)
async def test_integration_error_status_follows_error_kind(error, status):
    """
    Статус ответа выбирается по виду ошибки, а подкласс наследует статус предка
    """
    response = await integration_error_response(None, error)
    assert response.status_code == status
    assert json.loads(response.body) == {"detail": "сбой"}


@pytest.mark.anyio
async def test_service_statuses_override_common_table():
    """
    Таблица сервиса уточняет статус своего вида ошибки и не мешает остальным
    """
    respond = integration_error_handler({ServiceSpecific: HTTPStatus.CONFLICT})
    specific = await respond(None, ServiceSpecific("настрой", "not_configured"))
    common = await respond(None, IntegrationNotConfigured("настрой"))
    assert specific.status_code == HTTPStatus.CONFLICT
    assert json.loads(specific.body) == {"detail": "настрой", "code": "not_configured"}
    assert common.status_code == HTTPStatus.SERVICE_UNAVAILABLE


APPLE_KEY = "appleid"
APPLE_ENV = EnvSecrets({APPLE_KEY: "APPLE_APP_PASSWORD"}, usernames={APPLE_KEY: "APPLE_ID"})


@pytest.fixture
def apple_env(monkeypatch):
    """
    Запасная учётная запись iCloud в переменных окружения
    """
    monkeypatch.setenv("APPLE_APP_PASSWORD", "env-password")
    monkeypatch.setenv("APPLE_ID", "env@icloud.test")


@pytest.mark.anyio
@pytest.mark.parametrize(("base_url", "token"), [("", TOKEN), (BASE_URL, ""), ("", "")])
async def test_without_credentials_values_come_from_env(apple_env, base_url, token):
    """
    Без адреса или токена Credentials сервис берёт запись из окружения и Credentials не зовёт
    """

    def forbidden(request: httpx.Request) -> httpx.Response:
        raise AssertionError("Credentials не должен вызываться")

    async with httpx.AsyncClient(transport=httpx.MockTransport(forbidden)) as client:
        source = credentials_or_env(client, base_url, token, APPLE_ENV)
        assert await source.record(APPLE_KEY) == ServiceRecord("env-password", "env@icloud.test")
        assert await source.get(APPLE_KEY) == "env-password"


@pytest.mark.anyio
@pytest.mark.parametrize("handler", [unreachable, slow, lambda request: httpx.Response(404)])
async def test_credentials_down_or_empty_falls_back_to_env(apple_env, handler):
    """
    Лежащий, медленный или пустой Credentials не мешает взять запись из окружения
    """
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        source = credentials_or_env(client, BASE_URL, TOKEN, APPLE_ENV)
        assert await source.record(APPLE_KEY) == ServiceRecord("env-password", "env@icloud.test")


@pytest.mark.anyio
async def test_credentials_record_wins_over_env(apple_env):
    """
    Запись Credentials важнее окружения: окружение — только запасной вариант
    """
    body = {"value": "vault-password", "username": "vault@icloud.test"}
    async with httpx.AsyncClient(
        transport=httpx.MockTransport(lambda request: httpx.Response(200, json=body))
    ) as client:
        source = credentials_or_env(client, BASE_URL, TOKEN, APPLE_ENV)
        record = await source.record(APPLE_KEY)
    assert record == ServiceRecord("vault-password", "vault@icloud.test")


@pytest.mark.anyio
async def test_env_record_without_value_is_missing(monkeypatch):
    """
    Логин без значения не даёт записи: настроить секрет — значит задать значение
    """
    monkeypatch.delenv("APPLE_APP_PASSWORD", raising=False)
    monkeypatch.setenv("APPLE_ID", "env@icloud.test")
    assert await APPLE_ENV.record(APPLE_KEY) is None
    assert await APPLE_ENV.get("other") is None
