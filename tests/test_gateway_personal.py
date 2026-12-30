"""
Проверки маршрутов личных разделов и бота Telegram в Gateway
"""

import httpx
import pytest

from services.gateway.dependencies import GatewayDependencies
from services.gateway.main import app
from tests.test_gateway_health import gateway_client  # noqa: F401

pytestmark = pytest.mark.anyio

RECORD = "00000000-0000-0000-0000-000000000001"


class UpstreamBody(httpx.AsyncByteStream):
    """
    Тело ответа сервиса, которое читается потоком, как у настоящего соединения

    MockTransport сразу читает тело, заданное байтами, а потоковым маршрутам Gateway
    нужно непрочитанное.
    """

    def __init__(self, body: bytes) -> None:
        """
        Запомнить тело ответа
        """
        self._body = body

    async def __aiter__(self):
        """
        Отдать тело двумя частями
        """
        yield self._body[:1]
        yield self._body[1:]


def upstream_response(status: int, body: bytes, headers: dict[str, str]) -> httpx.Response:
    """
    Собрать ответ сервиса с непрочитанным телом
    """
    return httpx.Response(
        status, stream=UpstreamBody(body), headers={"content-length": str(len(body)), **headers}
    )


@pytest.mark.parametrize(
    ("method", "path", "host"),
    [
        ("GET", "/wishlist/items", "wishlist.test"),
        ("POST", "/wishlist/items/bulk-delete", "wishlist.test"),
        ("PATCH", f"/wishlist/items/{RECORD}", "wishlist.test"),
        ("GET", "/wishlist/categories", "wishlist.test"),
        ("GET", "/wishlist/totals", "wishlist.test"),
        ("GET", "/notes/items", "notes.test"),
        ("POST", "/notes/items/bulk-delete", "notes.test"),
        ("PATCH", f"/notes/items/{RECORD}", "notes.test"),
        ("POST", f"/notes/items/{RECORD}/steps", "notes.test"),
        ("PATCH", f"/notes/steps/{RECORD}", "notes.test"),
        ("DELETE", f"/notes/steps/{RECORD}", "notes.test"),
        ("GET", "/notes/folders", "notes.test"),
        ("POST", "/notes/folders", "notes.test"),
        ("PATCH", f"/notes/folders/{RECORD}", "notes.test"),
        ("DELETE", f"/notes/folders/{RECORD}", "notes.test"),
        ("GET", "/notes/tags", "notes.test"),
        ("GET", "/notes/inbox", "notes.test"),
        ("GET", "/notes/features", "notes.test"),
        ("POST", f"/notes/items/{RECORD}/publication-draft", "notes.test"),
        ("POST", "/notes/publication-links/sync", "notes.test"),
        ("GET", "/museum/overview", "museum.test"),
        ("GET", "/museum/works/daily", "museum.test"),
        ("GET", "/museum/works/random", "museum.test"),
        ("GET", "/museum/works", "museum.test"),
        ("POST", "/museum/works/bulk-delete", "museum.test"),
        ("PATCH", f"/museum/works/{RECORD}", "museum.test"),
        ("POST", f"/museum/works/{RECORD}/images", "museum.test"),
        ("GET", f"/museum/images/{RECORD}/content", "museum.test"),
        ("PATCH", f"/museum/images/{RECORD}", "museum.test"),
        ("DELETE", f"/museum/images/{RECORD}", "museum.test"),
        ("GET", "/museum/halls", "museum.test"),
        ("POST", "/museum/halls", "museum.test"),
        ("GET", f"/museum/halls/{RECORD}", "museum.test"),
        ("PATCH", f"/museum/halls/{RECORD}", "museum.test"),
        ("DELETE", f"/museum/halls/{RECORD}", "museum.test"),
        ("POST", f"/museum/halls/{RECORD}/works", "museum.test"),
        ("PATCH", f"/museum/halls/{RECORD}/works/{RECORD}", "museum.test"),
        ("DELETE", f"/museum/halls/{RECORD}/works/{RECORD}", "museum.test"),
        ("GET", "/moodboards/boards", "moodboards.test"),
        ("POST", "/moodboards/boards", "moodboards.test"),
        ("POST", "/moodboards/boards/bulk-delete", "moodboards.test"),
        ("GET", f"/moodboards/boards/{RECORD}", "moodboards.test"),
        ("PATCH", f"/moodboards/boards/{RECORD}", "moodboards.test"),
        ("GET", f"/moodboards/boards/{RECORD}/content", "moodboards.test"),
        ("GET", "/moodboards/folders", "moodboards.test"),
        ("POST", "/moodboards/folders", "moodboards.test"),
        ("PATCH", f"/moodboards/folders/{RECORD}", "moodboards.test"),
        ("DELETE", f"/moodboards/folders/{RECORD}", "moodboards.test"),
        ("GET", "/care/skin/schedule", "care.test"),
        ("PUT", "/care/skin/schedule/5/evening", "care.test"),
        ("GET", "/care/days/2026-12-18", "care.test"),
        ("GET", "/care/skin/products", "care.test"),
        ("PATCH", f"/care/skin/products/{RECORD}", "care.test"),
        ("GET", "/care/medicines", "care.test"),
        ("POST", "/care/medicines/bulk-delete", "care.test"),
        ("PUT", f"/care/medicines/{RECORD}/intakes", "care.test"),
        ("GET", f"/care/recipes/{RECORD}", "care.test"),
        ("POST", "/care/recipes", "care.test"),
        ("GET", "/care/prescriptions", "care.test"),
        ("POST", f"/care/prescriptions/{RECORD}/images", "care.test"),
        ("GET", f"/care/prescription-images/{RECORD}/content", "care.test"),
        ("DELETE", f"/care/prescription-images/{RECORD}", "care.test"),
        ("GET", "/tracker/items", "tracker.test"),
        ("PATCH", f"/tracker/items/{RECORD}", "tracker.test"),
        ("GET", f"/tracker/images/{RECORD}/content", "tracker.test"),
        ("DELETE", f"/tracker/images/{RECORD}", "tracker.test"),
        ("POST", f"/tracker/items/{RECORD}/media", "tracker.test"),
        ("PATCH", f"/tracker/media/{RECORD}", "tracker.test"),
        ("DELETE", f"/tracker/media/{RECORD}", "tracker.test"),
        ("GET", f"/tracker/media/{RECORD}/stream", "tracker.test"),
        ("GET", f"/tracker/media/{RECORD}/subtitles/3", "tracker.test"),
        ("POST", f"/tracker/items/{RECORD}/quotes", "tracker.test"),
        ("PATCH", f"/tracker/quotes/{RECORD}", "tracker.test"),
        ("DELETE", f"/tracker/quotes/{RECORD}", "tracker.test"),
        ("POST", f"/tracker/items/{RECORD}/notes", "tracker.test"),
        ("PATCH", f"/tracker/notes/{RECORD}", "tracker.test"),
        ("DELETE", f"/tracker/notes/{RECORD}", "tracker.test"),
        ("GET", "/tracker/creators", "tracker.test"),
        ("GET", "/tracker/creators/top", "tracker.test"),
        ("GET", "/tracker/features", "tracker.test"),
        ("POST", "/tracker/diary-links/sync", "tracker.test"),
        ("POST", f"/tracker/items/{RECORD}/diary-entry", "tracker.test"),
        ("POST", f"/tracker/items/{RECORD}/publication-draft", "tracker.test"),
        ("POST", "/tracker/publication-links/sync", "tracker.test"),
        ("GET", f"/tracker/publications/{RECORD}/materials", "tracker.test"),
        ("POST", f"/tracker/publications/{RECORD}/materials", "tracker.test"),
        ("GET", f"/tracker/publications/{RECORD}/item-materials", "tracker.test"),
        ("POST", f"/tracker/publications/{RECORD}/item-materials", "tracker.test"),
        ("GET", f"/diary/photos/{RECORD}/content", "diary.test"),
        ("DELETE", f"/diary/photos/{RECORD}", "diary.test"),
        ("GET", "/diary/calendar", "diary.test"),
        ("GET", "/diary/memories/on-this-day", "diary.test"),
        ("GET", "/diary/memories/random", "diary.test"),
        ("GET", "/diary/tags", "diary.test"),
        ("GET", "/diary/photos", "diary.test"),
        ("GET", "/diary/templates", "diary.test"),
        ("PATCH", f"/diary/templates/{RECORD}", "diary.test"),
        ("DELETE", f"/diary/templates/{RECORD}", "diary.test"),
        ("POST", f"/credentials/{RECORD}/reveal", "credentials.test"),
        ("GET", "/credentials/groups", "credentials.test"),
        ("GET", "/credentials/export", "credentials.test"),
        ("POST", "/credentials/import", "credentials.test"),
        ("GET", "/publications/features", "publications.test"),
        ("GET", "/publications/source-types", "publications.test"),
        ("POST", f"/publications/{RECORD}/publish", "publications.test"),
        ("POST", f"/publications/{RECORD}/diary-entry", "publications.test"),
        ("GET", f"/publications/illustrations/{RECORD}/content", "publications.test"),
        ("POST", f"/publications/{RECORD}/quotes", "publications.test"),
        ("PATCH", f"/publications/quotes/{RECORD}", "publications.test"),
        ("GET", f"/publications/{RECORD}/versions", "publications.test"),
        ("POST", f"/publications/versions/{RECORD}/restore", "publications.test"),
        ("GET", "/roadmap", "roadmap.test"),
        ("GET", "/roadmap/export", "roadmap.test"),
        ("GET", "/roadmap/projects", "roadmap.test"),
        ("POST", "/roadmap/projects", "roadmap.test"),
        ("GET", f"/roadmap/projects/{RECORD}", "roadmap.test"),
        ("PATCH", f"/roadmap/projects/{RECORD}", "roadmap.test"),
        ("DELETE", f"/roadmap/projects/{RECORD}", "roadmap.test"),
        ("GET", f"/roadmap/projects/{RECORD}/export", "roadmap.test"),
        ("POST", f"/roadmap/projects/{RECORD}/areas", "roadmap.test"),
        ("PATCH", f"/roadmap/projects/{RECORD}/areas/{RECORD}", "roadmap.test"),
        ("DELETE", f"/roadmap/projects/{RECORD}/areas/{RECORD}", "roadmap.test"),
        ("POST", "/roadmap/tasks", "roadmap.test"),
        ("PATCH", f"/roadmap/tasks/{RECORD}", "roadmap.test"),
        ("DELETE", f"/roadmap/tasks/{RECORD}", "roadmap.test"),
        ("GET", "/planner/days/2026-12-16", "planner.test"),
        ("GET", "/planner/suggestions", "planner.test"),
        ("POST", "/planner/items", "planner.test"),
        ("PATCH", f"/planner/items/{RECORD}", "planner.test"),
        ("DELETE", f"/planner/items/{RECORD}", "planner.test"),
        ("GET", "/planner/routines", "planner.test"),
        ("POST", "/planner/routines", "planner.test"),
        ("GET", f"/planner/routines/{RECORD}", "planner.test"),
        ("PATCH", f"/planner/routines/{RECORD}", "planner.test"),
        ("DELETE", f"/planner/routines/{RECORD}", "planner.test"),
        ("POST", "/planner/days/2026-12-16/calendar-sync", "planner.test"),
        ("GET", "/planner/templates", "planner.test"),
        ("POST", "/planner/templates", "planner.test"),
        ("DELETE", f"/planner/templates/{RECORD}", "planner.test"),
        ("GET", "/telegram/status", "telegram.test"),
        ("PUT", "/telegram/polling", "telegram.test"),
        ("GET", "/telegram/journal", "telegram.test"),
        ("POST", "/telegram/messages", "telegram.test"),
        ("POST", "/telegram/share/day", "telegram.test"),
        ("POST", f"/telegram/share/tracker-items/{RECORD}", "telegram.test"),
        ("GET", "/exporter/blocks", "exporter.test"),
        ("GET", "/exporter/files", "exporter.test"),
        ("POST", "/exporter/files", "exporter.test"),
        ("GET", "/exporter/files/octopus-export-20261217-120000.cexp", "exporter.test"),
        ("DELETE", "/exporter/files/octopus-export-20261217-120000.cexp", "exporter.test"),
        ("GET", "/exporter/installer", "exporter.test"),
        ("GET", "/exporter/jobs", "exporter.test"),
        ("POST", "/exporter/jobs", "exporter.test"),
        ("GET", f"/exporter/jobs/{RECORD}", "exporter.test"),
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
        return upstream_response(418, b'{"from": "service"}', {"content-type": "application/json"})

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


@pytest.mark.parametrize("method", ["GET", "POST"])
async def test_gateway_drops_publication_reviews(gateway_client, method):  # noqa: F811
    """
    Не проксировать убранную AI-проверку публикаций
    """
    response = await gateway_client.request(method, f"/publications/{RECORD}/reviews", json={})
    assert response.status_code == 404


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
        return upstream_response(201, b"png", {"content-type": "image/png"})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as upstream:
        app.state.dependencies = GatewayDependencies(upstream, app.state.dependencies.urls)
        response = await gateway_client.post(
            f"/diary/entries/{RECORD}/photos", files={"file": ("a.png", b"\x89PNG-data")}
        )
    assert response.status_code == 201 and response.headers["content-type"] == "image/png"
    assert seen["type"].startswith("multipart/form-data; boundary=")
    assert b"\x89PNG-data" in seen["body"]


async def test_gateway_streams_video_ranges(gateway_client):  # noqa: F811
    """
    Передать запрос диапазона видео и вернуть частичный ответ с его заголовками
    """
    seen = {}

    def handle(request: httpx.Request) -> httpx.Response:
        """
        Ответить частью видео на запрос диапазона
        """
        seen["range"] = request.headers.get("range")
        return upstream_response(
            206,
            b"0123456789",
            {
                "content-type": "video/mp4",
                "content-range": "bytes 10-19/1000",
                "accept-ranges": "bytes",
                "set-cookie": "leak=1",
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as upstream:
        app.state.dependencies = GatewayDependencies(upstream, app.state.dependencies.urls)
        response = await gateway_client.get(
            f"/diary/photos/{RECORD}/content", headers={"range": "bytes=10-19"}
        )
    assert seen["range"] == "bytes=10-19"
    assert response.status_code == 206 and response.content == b"0123456789"
    assert response.headers["content-range"] == "bytes 10-19/1000"
    assert response.headers["accept-ranges"] == "bytes"
    assert response.headers["content-length"] == "10" and "set-cookie" not in response.headers


async def test_gateway_streamed_route_reports_unavailable_service(gateway_client):  # noqa: F811
    """
    Ответить ошибкой Gateway, если сервис с файлами недоступен
    """

    def handle(request: httpx.Request) -> httpx.Response:
        """
        Сымитировать отказ соединения
        """
        raise httpx.ConnectError("refused", request=request)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as upstream:
        app.state.dependencies = GatewayDependencies(upstream, app.state.dependencies.urls)
        response = await gateway_client.get(f"/diary/photos/{RECORD}/content")
    assert response.status_code == 503


@pytest.mark.parametrize(
    ("variable", "path", "expected"),
    [
        ("PLANNER_CALENDAR_SECONDS", "/planner/days/2026-12-16", 10),
        ("PLANNER_SUGGESTIONS_SECONDS", "/planner/suggestions", 10),
    ],
)
async def test_gateway_waits_planner_budgets(
    gateway_client,  # noqa: F811
    monkeypatch,
    variable,
    path,
    expected,
):
    """
    Ждать день и подсказки дольше обычного таймаута: planner ходит в iCloud и разделы
    """
    monkeypatch.setenv(variable, "8")
    seen = {}

    def handle(request: httpx.Request) -> httpx.Response:
        """
        Сохранить таймаут запроса
        """
        seen["timeout"] = request.extensions["timeout"]["read"]
        return httpx.Response(200, json={})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as upstream:
        app.state.dependencies = GatewayDependencies(upstream, app.state.dependencies.urls)
        await gateway_client.get(path)
    assert seen["timeout"] == expected


async def test_gateway_waits_for_tracker_media_probe(gateway_client):  # noqa: F811
    """
    Передать фильм телом запроса и ждать ответа дольше обычного, пока Tracker читает дорожки
    """
    seen = {}

    def handle(request: httpx.Request) -> httpx.Response:
        """
        Сохранить тело, имя файла и бюджет ожидания ответа
        """
        seen["body"] = request.content
        seen["name"] = request.url.params["name"]
        seen["timeout"] = request.extensions["timeout"]["read"]
        return upstream_response(201, b"{}", {"content-type": "application/json"})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as upstream:
        app.state.dependencies = GatewayDependencies(upstream, app.state.dependencies.urls)
        response = await gateway_client.post(
            f"/tracker/items/{RECORD}/media", params={"name": "S01E01.mkv"}, content=b"movie"
        )
    assert response.status_code == 201
    assert seen == {"body": b"movie", "name": "S01E01.mkv", "timeout": 300.0}


@pytest.mark.parametrize("materials", ["materials", "item-materials"])
@pytest.mark.parametrize("method", ["GET", "POST"])
async def test_gateway_waits_for_publication_materials(gateway_client, method, materials):  # noqa: F811
    """
    Ждать сверки и переноса картинок публикации дольше обычного запроса
    """
    seen = {}

    def handle(request: httpx.Request) -> httpx.Response:
        """
        Сохранить бюджет ожидания ответа
        """
        seen["timeout"] = request.extensions["timeout"]["read"]
        return upstream_response(200, b"{}", {"content-type": "application/json"})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as upstream:
        app.state.dependencies = GatewayDependencies(upstream, app.state.dependencies.urls)
        await gateway_client.request(method, f"/tracker/publications/{RECORD}/{materials}")
    assert seen == {"timeout": 120.0}
