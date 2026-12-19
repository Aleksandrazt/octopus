"""
Проверки защиты Gateway: Host, источник запроса, заголовки, размер тела, параметры пути и
токен Credentials
"""

import logging
from collections.abc import AsyncIterator

import httpx
import pytest

from services.gateway.dependencies import GatewayDependencies
from services.gateway.main import app
from services.gateway.service_name import Service
from services.gateway.settings import (
    DEFAULT_ALLOWED_HOSTS,
    MISSING_CREDENTIALS_TOKEN,
    GatewaySettings,
    bearer_headers,
)
from tests.test_gateway_health import gateway_client  # noqa: F401
from tests.test_gateway_personal import upstream_response

pytestmark = pytest.mark.anyio

RECORD = "00000000-0000-0000-0000-000000000001"
SMALL_LIMIT = 8
TOO_BIG = b"x" * (SMALL_LIMIT + 1)


class Upstream:
    """
    Сервис-заглушка: запоминает пришедшие запросы и отвечает 200
    """

    def __init__(self) -> None:
        """
        Начать с пустого списка запросов
        """
        self.requests: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        """
        Сохранить запрос и ответить JSON
        """
        self.requests.append(request)
        return upstream_response(200, b"{}", {"content-type": "application/json"})


@pytest.fixture
async def upstream(gateway_client):  # noqa: F811
    """
    Подменить HTTP-клиент Gateway заглушкой сервиса с общим пределом тела SMALL_LIMIT
    """
    service = Upstream()
    async with httpx.AsyncClient(transport=httpx.MockTransport(service)) as client:
        app.state.dependencies = GatewayDependencies(
            client, app.state.dependencies.urls, max_body_bytes=SMALL_LIMIT
        )
        yield service


def use_service_headers(headers: dict[Service, dict[str, str]]) -> None:
    """
    Задать заголовки, которые Gateway добавляет к запросам в сервисы
    """
    current = app.state.dependencies
    app.state.dependencies = GatewayDependencies(
        current.client, current.urls, headers, current.max_body_bytes
    )


@pytest.mark.parametrize("host", ["evil.example", "rebind.attacker.test:8000", ""])
async def test_gateway_rejects_foreign_host(gateway_client, host):  # noqa: F811
    """
    Отклонить запрос с чужим Host: так выглядит DNS rebinding
    """
    response = await gateway_client.get("/health", headers={"host": host})

    assert response.status_code == 400
    assert response.headers["x-content-type-options"] == "nosniff"


@pytest.mark.parametrize("host", ["localhost:5173", "127.0.0.1:8000", "gateway", "localhost"])
async def test_gateway_accepts_own_hosts(gateway_client, host):  # noqa: F811
    """
    Принять запросы через прокси Vite, nginx, проброшенный порт и внутреннюю сеть
    """
    assert (await gateway_client.get("/health", headers={"host": host})).status_code == 200


@pytest.mark.parametrize(
    "headers",
    [
        {"origin": "http://evil.example"},
        {"origin": "null"},
        {"sec-fetch-site": "cross-site"},
        {"origin": "http://localhost:3000", "sec-fetch-site": "cross-site"},
    ],
)
@pytest.mark.parametrize("method", ["POST", "PUT", "PATCH", "DELETE"])
async def test_gateway_rejects_cross_site_writes(upstream, gateway_client, method, headers):  # noqa: F811
    """
    Не пропускать в сервис изменяющий запрос со страницы чужого сайта
    """
    response = await gateway_client.request(method, f"/wishlist/items/{RECORD}", headers=headers)

    assert response.status_code == 403
    assert upstream.requests == []


@pytest.mark.parametrize(
    "headers",
    [
        {},
        {"origin": "http://localhost:5173", "sec-fetch-site": "same-origin"},
        {"origin": "http://127.0.0.1:3000"},
        {"sec-fetch-site": "same-site"},
    ],
)
async def test_gateway_forwards_own_writes(upstream, gateway_client, headers):  # noqa: F811
    """
    Пропустить запрос со страницы приложения и запрос сервиса без Origin
    """
    response = await gateway_client.post("/wishlist/items/bulk-delete", headers=headers)

    assert response.status_code == 200
    assert len(upstream.requests) == 1


async def test_gateway_allows_cross_site_reads(upstream, gateway_client):  # noqa: F811
    """
    Чтение с чужим Origin не меняет данных и проходит: ответ браузер всё равно не отдаст
    """
    response = await gateway_client.get(
        "/wishlist/items", headers={"origin": "http://evil.example"}
    )

    assert response.status_code == 200


@pytest.mark.parametrize("path", ["/docs", "/redoc", "/openapi.json"])
async def test_gateway_hides_api_docs(gateway_client, path):  # noqa: F811
    """
    Без GATEWAY_DOCS документация API не открыта
    """
    assert (await gateway_client.get(path)).status_code == 404


async def test_gateway_marks_responses_nosniff(upstream, gateway_client):  # noqa: F811
    """
    Добавить nosniff к собственным ответам Gateway и к ответам сервисов
    """
    own = await gateway_client.get("/health")
    forwarded = await gateway_client.get("/wishlist/items")
    streamed = await gateway_client.get(f"/diary/photos/{RECORD}/content")

    for response in (own, forwarded, streamed):
        assert response.headers["x-content-type-options"] == "nosniff"


async def test_gateway_rejects_declared_large_body(upstream, gateway_client):  # noqa: F811
    """
    Ответить 413 по Content-Length, не передавая тело в сервис
    """
    response = await gateway_client.post("/wishlist/items", content=TOO_BIG)

    assert response.status_code == 413
    assert upstream.requests == []


async def chunks(*parts: bytes) -> AsyncIterator[bytes]:
    """
    Тело запроса без Content-Length, частями
    """
    for part in parts:
        yield part


async def test_gateway_rejects_chunked_large_body(upstream, gateway_client):  # noqa: F811
    """
    Оборвать буферизуемое тело без Content-Length, как только оно превысило предел
    """
    response = await gateway_client.post(
        "/wishlist/items", content=chunks(TOO_BIG[:4], TOO_BIG[4:])
    )

    assert response.status_code == 413
    assert upstream.requests == []


async def test_gateway_limits_streamed_upload(upstream, gateway_client):  # noqa: F811
    """
    Потоковая загрузка без своего предела ограничена общим пределом Gateway
    """
    declared = await gateway_client.post(f"/tracker/items/{RECORD}/images", content=TOO_BIG)
    chunked = await gateway_client.post(
        f"/tracker/items/{RECORD}/images", content=chunks(TOO_BIG[:4], TOO_BIG[4:])
    )

    assert declared.status_code == 413
    assert chunked.status_code == 413


@pytest.mark.parametrize(
    "path",
    [
        f"/diary/entries/{RECORD}/photos",
        f"/tracker/items/{RECORD}/media",
        "/exporter/files",
    ],
)
async def test_gateway_keeps_large_upload_routes(upstream, gateway_client, path):  # noqa: F811
    """
    Загрузки видео, фильмов и архивов идут со своим пределом, больше общего
    """
    response = await gateway_client.post(path, content=TOO_BIG)

    assert response.status_code == 200
    assert upstream.requests[0].content == TOO_BIG


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("GET", "/diary/photos/%2E%2E/content"),
        ("GET", "/diary/photos/./content"),
        ("PATCH", "/credentials/%2e"),
        ("POST", "/credentials/%2E%2E/reveal"),
        ("DELETE", "/exporter/files/.."),
    ],
)
async def test_gateway_rejects_dot_segments(upstream, gateway_client, method, path):  # noqa: F811
    """
    Не передавать в сервис параметр пути «.» или «..»: он сменил бы путь в сервисе
    """
    response = await gateway_client.request(method, path)

    assert response.status_code in (404, 405)
    assert upstream.requests == []


async def test_gateway_signs_credentials_requests(upstream, gateway_client):  # noqa: F811
    """
    Добавить токен Gateway к запросам в Credentials вместо заголовка браузера
    """
    use_service_headers({Service.CREDENTIALS: bearer_headers("gateway-token")})
    browser = {"authorization": "Bearer from-browser"}

    await gateway_client.get("/credentials/groups", headers=browser)
    await gateway_client.post(f"/credentials/{RECORD}/reveal", headers=browser)
    await gateway_client.get("/monitoring/services/credentials/log")
    await gateway_client.get("/wishlist/items", headers=browser)

    *credentials, wishlist = upstream.requests
    assert [request.headers["authorization"] for request in credentials] == [
        "Bearer gateway-token"
    ] * 3
    assert "authorization" not in wishlist.headers


async def test_gateway_forwards_credentials_without_empty_token(upstream, gateway_client):  # noqa: F811
    """
    Без токена запрос в Credentials идёт без Authorization: сервис сам ответит 401
    """
    use_service_headers({Service.CREDENTIALS: bearer_headers("")})

    await gateway_client.get("/credentials/groups", headers={"authorization": "Bearer x"})

    assert "authorization" not in upstream.requests[0].headers


def test_settings_defaults(monkeypatch):
    """
    Без переменных окружения документация выключена, хосты и предел — по умолчанию
    """
    for name in ("GATEWAY_ALLOWED_HOSTS", "GATEWAY_DOCS", "GATEWAY_MAX_BODY_BYTES"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.delenv("CREDENTIALS_TOKEN", raising=False)
    monkeypatch.delenv("CREDENTIALS_TOKEN_FILE", raising=False)

    settings = GatewaySettings.from_env()

    assert settings.allowed_hosts == DEFAULT_ALLOWED_HOSTS
    assert settings.docs_urls() == {"docs_url": None, "redoc_url": None, "openapi_url": None}
    assert settings.service_headers == {Service.CREDENTIALS: {}}


def test_settings_from_env(monkeypatch, tmp_path):
    """
    Прочитать хосты, флаг документации, предел тела и токен Credentials из файла
    """
    token = tmp_path / "gateway_credentials_token"
    token.write_text("file-token\n", encoding="utf-8")
    monkeypatch.setenv("GATEWAY_ALLOWED_HOSTS", " Octopus.Local , 127.0.0.1,")
    monkeypatch.setenv("GATEWAY_DOCS", "1")
    monkeypatch.setenv("GATEWAY_MAX_BODY_BYTES", "1024")
    monkeypatch.setenv("CREDENTIALS_URL", "http://credentials:8000")
    monkeypatch.delenv("CREDENTIALS_TOKEN", raising=False)
    monkeypatch.setenv("CREDENTIALS_TOKEN_FILE", str(token))

    settings = GatewaySettings.from_env()

    assert settings.allowed_hosts == ("octopus.local", "127.0.0.1")
    assert settings.docs_urls() == {}
    assert settings.max_body_bytes == 1024
    assert settings.service_headers == {Service.CREDENTIALS: {"Authorization": "Bearer file-token"}}


@pytest.mark.parametrize(
    ("credentials_url", "warned"), [("", False), ("http://credentials:8000", True)]
)
def test_settings_start_without_credentials_token_file(
    monkeypatch, tmp_path, caplog, credentials_url, warned
):
    """
    Gateway стартует без блока Credentials и без выданного файла токена: заголовка нет,
    а при заданном адресе Credentials журнал объясняет почему
    """
    monkeypatch.setenv("CREDENTIALS_URL", credentials_url)
    monkeypatch.delenv("CREDENTIALS_TOKEN", raising=False)
    monkeypatch.setenv("CREDENTIALS_TOKEN_FILE", str(tmp_path / "missing"))

    with caplog.at_level(logging.WARNING, logger="services.gateway.settings"):
        settings = GatewaySettings.from_env()

    assert settings.service_headers == {Service.CREDENTIALS: {}}
    assert (MISSING_CREDENTIALS_TOKEN in caplog.text) is warned
