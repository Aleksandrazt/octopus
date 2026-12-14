"""
Проверки маршрутов Wishlist, Diary, Credentials и Publications в Gateway
"""

import httpx
import pytest

from services.gateway.dependencies import GatewayDependencies
from services.gateway.main import app
from tests.test_gateway_health import gateway_client  # noqa: F401

pytestmark = pytest.mark.anyio

RECORD = "00000000-0000-0000-0000-000000000001"


@pytest.mark.parametrize(
    ("method", "path", "host"),
    [
        ("GET", "/wishlist/items", "wishlist.test"),
        ("POST", "/wishlist/items/bulk-delete", "wishlist.test"),
        ("PATCH", f"/wishlist/items/{RECORD}", "wishlist.test"),
        ("GET", f"/diary/photos/{RECORD}/content", "diary.test"),
        ("DELETE", f"/diary/photos/{RECORD}", "diary.test"),
        ("POST", f"/credentials/{RECORD}/reveal", "credentials.test"),
        ("GET", "/credentials/groups", "credentials.test"),
        ("GET", "/credentials/export", "credentials.test"),
        ("POST", "/credentials/import", "credentials.test"),
        ("GET", "/publications/channels", "publications.test"),
        ("PUT", f"/publications/{RECORD}/schedule", "publications.test"),
        ("POST", f"/publications/{RECORD}/reviews", "publications.test"),
    ],
)
async def test_gateway_forwards_personal_routes(gateway_client, method, path, host):  # noqa: F811
    """
    Передать запрос в сервис по тому же пути и вернуть его статус
    """
    seen = {}

    def handle(request: httpx.Request) -> httpx.Response:
        """
        Сохранить запрос, пришедший в сервис
        """
        seen["request"] = request
        return httpx.Response(418, json={"from": host})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as upstream:
        app.state.dependencies = GatewayDependencies(upstream, app.state.dependencies.urls)
        response = await gateway_client.request(method, path, params={"limit": "5"})
    assert response.status_code == 418
    assert seen["request"].url.host == host and seen["request"].url.path == path
    assert seen["request"].url.params["limit"] == "5"


async def test_gateway_keeps_no_store_for_revealed_values(gateway_client):  # noqa: F811
    """
    Сохранить запрет кэширования, с которым сервис отдаёт открытые значения
    """

    def handle(request: httpx.Request) -> httpx.Response:
        """
        Ответить экспортом с запретом кэширования
        """
        return httpx.Response(200, json={"items": []}, headers={"cache-control": "no-store"})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as upstream:
        app.state.dependencies = GatewayDependencies(upstream, app.state.dependencies.urls)
        response = await gateway_client.get("/credentials/export")
    assert response.headers["cache-control"] == "no-store"


async def test_gateway_hides_internal_secrets(gateway_client):  # noqa: F811
    """
    Не открывать маршрут выдачи секретов сервисам
    """
    assert (await gateway_client.get("/internal/secrets/any")).status_code == 404


async def test_gateway_streams_multipart_and_files(gateway_client):  # noqa: F811
    """
    Передать multipart-загрузку с границей и вернуть тип файла из ответа сервиса
    """
    seen = {}

    def handle(request: httpx.Request) -> httpx.Response:
        """
        Проверить тело загрузки и вернуть изображение
        """
        seen["type"] = request.headers["content-type"]
        seen["body"] = request.content
        return httpx.Response(201, content=b"png", headers={"content-type": "image/png"})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as upstream:
        app.state.dependencies = GatewayDependencies(upstream, app.state.dependencies.urls)
        response = await gateway_client.post(
            f"/diary/entries/{RECORD}/photos", files={"file": ("a.png", b"\x89PNG-data")}
        )
    assert response.status_code == 201 and response.headers["content-type"] == "image/png"
    assert seen["type"].startswith("multipart/form-data; boundary=")
    assert b"\x89PNG-data" in seen["body"]


async def test_gateway_uses_ai_budget_for_reviews(gateway_client, monkeypatch):  # noqa: F811
    """
    Ждать ответа на AI-проверку дольше обычного таймаута Gateway
    """
    monkeypatch.setenv("AI_REQUEST_SECONDS", "40")
    seen = {}

    def handle(request: httpx.Request) -> httpx.Response:
        """
        Сохранить таймаут запроса
        """
        seen["timeout"] = request.extensions["timeout"]["read"]
        return httpx.Response(201, json={})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as upstream:
        app.state.dependencies = GatewayDependencies(upstream, app.state.dependencies.urls)
        await gateway_client.post(f"/publications/{RECORD}/reviews", json={})
    assert seen["timeout"] == 42
