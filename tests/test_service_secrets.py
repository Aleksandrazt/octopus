"""
Проверки чтения записей Credentials сервисами-потребителями
"""

import httpx
import pytest

from services.common.errors import IntegrationError
from services.common.secrets import CredentialsSecrets, ServiceRecord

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
@pytest.mark.parametrize("status", [401, 403, 500])
async def test_record_refused_or_failed(status):
    """
    Отказ в доступе и ошибка Credentials — сбой интеграции
    """
    client, secrets = credentials(lambda request: httpx.Response(status))
    async with client:
        with pytest.raises(IntegrationError):
            await secrets.record("key")
