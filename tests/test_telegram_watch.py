"""
Тесты ссылок на просмотр больших файлов трекера с телефона
"""

from datetime import UTC, datetime, timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo

import httpx
import pytest
from fastapi.testclient import TestClient

from services.telegram.bot import BotService
from services.telegram.callbacks import Action, Callback, pack_id
from services.telegram.contracts import BotSettings
from services.telegram.journal import BotJournal, EventKind
from services.telegram.media import UPLOAD_LIMIT
from services.telegram.sections import Sections
from services.telegram.watch import (
    app_from_env,
    attribute_safe,
    create_watch_app,
    script_versions,
    watch_page,
)
from services.telegram.watch_links import WatchGrant, WatchLinks, WatchTokens
from tests.test_telegram import OWNER, TOKEN, FakeMessenger, FakeTracker, press, series

pytestmark = pytest.mark.anyio

ZONE = ZoneInfo("Europe/Moscow")
NOW = datetime(2026, 12, 17, 20, 0, tzinfo=UTC)
KEY = b"watch-key"
WATCH_URL = "http://192.168.1.10:8090"
TRACKER_URL = "http://tracker:8000"


def tokens(key: bytes = KEY, now: datetime = NOW) -> WatchTokens:
    """
    Подпись с фиксированными часами
    """
    return WatchTokens(key, lambda: now)


def grant(**extra) -> WatchGrant:
    """
    Разрешение на серию, действующее час
    """
    values = {
        "media_id": str(uuid4()),
        "video": True,
        "title": "Тьма · S1E5",
        "expires_at": NOW + timedelta(hours=1),
    }
    return WatchGrant(**(values | extra))


def test_token_round_trip_and_refusals():
    """
    Подпись проверяется, чужой ключ, правка, мусор и истёкший срок отклоняются
    """
    allowed = grant()
    token = tokens().sign(allowed)
    assert tokens().verify(token) == allowed
    assert tokens(b"other").verify(token) is None
    assert tokens(now=NOW + timedelta(hours=2)).verify(token) is None
    body, _, signature = token.partition(".")
    forged = tokens(b"other").sign(
        grant(media_id=allowed.media_id, expires_at=NOW + timedelta(days=30))
    )
    assert tokens().verify(f"{forged.partition('.')[0]}.{signature}") is None
    for garbage in ("", "abc", f"{body}.", f"{body}.!!!", "e30.AAAA"):
        assert tokens().verify(garbage) is None


def test_links_expire_after_lifetime():
    """
    Ссылка ведёт на страницу просмотра и живёт заданный срок
    """
    link = WatchLinks(tokens(), timedelta(hours=12)).issue(f"{WATCH_URL}/", "id", "Тьма", True)
    assert link.url.startswith(f"{WATCH_URL}/watch/")
    assert link.expires_at == NOW + timedelta(hours=12)


def big_series() -> tuple[dict, str]:
    """
    Сериал с готовой серией больше лимита Telegram
    """
    media_id = str(uuid4())
    media = {
        "id_": media_id,
        "kind": "video",
        "size": UPLOAD_LIMIT * 100,
        "file_name": "s01e05.mkv",
        "season": 1,
        "episode": 5,
        "playback": "ready",
    }
    return series(media=[media]), media_id


async def test_big_file_comes_as_watch_link():
    """
    Файл больше 50 МБ приходит ссылкой на просмотр, а не файлом
    """
    item, media_id = big_series()
    tracker = FakeTracker({item["id_"]: item})
    messenger, journal = FakeMessenger(), BotJournal()
    links = WatchLinks(tokens())
    service = BotService(messenger, Sections(tracker=tracker), ZONE, journal=journal, links=links)
    settings = BotSettings(TOKEN, frozenset({OWNER}), WATCH_URL)

    data = Callback(Action.MEDIA, (pack_id(item["id_"]), pack_id(media_id))).pack()
    await service.handle(settings, press(data))

    assert messenger.files == [] and tracker.streamed == []
    chat, reply = messenger.sent[-1]
    assert chat == OWNER
    assert f'href="{WATCH_URL}/watch/' in reply.text and "до 18.12 11:00" in reply.text
    token = reply.text.split("/watch/")[1].split('"')[0]
    allowed = tokens().verify(token)
    assert allowed is not None and allowed.media_id == media_id and allowed.video
    assert [entry.kind for entry in reversed(journal.latest(2))] == [
        EventKind.SHARED,
        EventKind.BUTTON,
    ]

    # Без адреса просмотра — объяснение, что настроить
    await service.handle(BotSettings(TOKEN, frozenset({OWNER})), press(data))
    assert "telegram.watch_url" in messenger.answers[-1]


def tracker_transport(seen: list[httpx.Request]) -> httpx.MockTransport:
    """
    Трекер, который отдаёт кусок файла по Range
    """

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if "missing" in request.url.path:
            return httpx.Response(404)
        return httpx.Response(
            206,
            stream=httpx.ByteStream(b"0123"),
            headers={
                "content-type": "video/mp4",
                "content-range": "bytes 0-3/100",
                "accept-ranges": "bytes",
                "set-cookie": "secret=1",
            },
        )

    return httpx.MockTransport(handler)


def watch_client(
    seen: list[httpx.Request], key: bytes | None = KEY, tracker_url: str = TRACKER_URL
) -> TestClient:
    """
    Сервис просмотра с поддельным трекером и часами «сейчас»
    """
    signer = WatchTokens(key) if key else None
    app = create_watch_app(signer, tracker_url, ZONE, tracker_transport(seen))
    return TestClient(app)


def test_watch_page_and_file_with_seeking():
    """
    Страница показывает плеер, файл идёт из трекера с перемоткой и без лишних заголовков
    """
    seen: list[httpx.Request] = []
    allowed = grant(title="<Тьма>", expires_at=datetime.now(UTC) + timedelta(hours=1))
    token = WatchTokens(KEY).sign(allowed)
    with watch_client(seen) as client:
        page = client.get(f"/watch/{token}")
        file = client.get(f"/watch/{token}/file", headers={"Range": "bytes=0-3"})
        head = client.head(f"/watch/{token}/file")

    assert page.status_code == 200 and "<video" in page.text
    assert f"http://testserver/watch/{token}/file" in page.text
    assert "&lt;Тьма&gt;" in page.text and "<Тьма>" not in page.text
    assert page.headers["cache-control"] == "no-store"
    assert file.status_code == 206 and file.content == b"0123"
    assert file.headers["content-range"] == "bytes 0-3/100"
    assert "set-cookie" not in file.headers
    assert head.status_code == 206 and head.content == b""
    assert str(seen[0].url) == f"{TRACKER_URL}/tracker/media/{allowed.media_id}/stream"
    assert seen[0].headers["range"] == "bytes=0-3"


def test_watch_page_uses_buffered_player_scripts():
    """
    Видео отдаётся плееру с буфером: адрес файла в data-src, скрипты плеера по порядку
    """
    allowed = grant(expires_at=datetime.now(UTC) + timedelta(hours=1))
    token = WatchTokens(KEY).sign(allowed)
    with watch_client([]) as client:
        page = client.get(f"/watch/{token}").text

    assert f'data-src="http://testserver/watch/{token}/file"' in page
    versions = script_versions()
    mp4box = page.index(
        f'src="http://testserver/watch/assets/mp4box.all.min.js?v={versions["mp4box.all.min.js"]}"'
    )
    player = page.index(
        f'src="http://testserver/watch/assets/watch-player.js?v={versions["watch-player.js"]}"'
    )
    assert mp4box < player
    assert 'id="buffer-status"' in page


def test_player_scripts_are_served_without_link():
    """
    Скрипты плеера отдаются как JavaScript без подписи, чужие имена — 404
    """
    seen: list[httpx.Request] = []
    with watch_client(seen) as client:
        player = client.get("/watch/assets/watch-player.js")
        mp4box = client.get("/watch/assets/mp4box.all.min.js")
        unknown = client.get("/watch/assets/secrets.env")
        # Имя «file» не превращает адрес скрипта в запрос файла по ссылке
        file_named = client.get("/watch/assets/file")
        traversal = client.get("/watch/assets/..%2Fwatch.py")

    assert player.status_code == 200 and "BufferedStream" in player.text
    assert player.headers["content-type"].startswith("text/javascript")
    assert player.headers["x-content-type-options"] == "nosniff"
    assert "immutable" in player.headers["cache-control"]
    assert mp4box.status_code == 200 and "MP4Box" in mp4box.text
    assert unknown.status_code == 404
    assert file_named.status_code == 404
    assert traversal.status_code == 404
    assert seen == []


def test_watch_page_escapes_quotes_in_attributes():
    """
    Кавычка в адресе или названии не выходит из атрибута href и src
    """
    hostile = 'http://host/watch/x"onmouseover="alert(1)/file'
    page = watch_page(attribute_safe(hostile), grant(title='"Тьма"'), ZONE)

    assert 'x"onmouseover' not in page
    assert "x&quot;onmouseover=&quot;alert(1)/file" in page
    assert "&quot;Тьма&quot;" in page


def test_watch_responses_forbid_type_sniffing():
    """
    Страница и файл просмотра запрещают браузеру угадывать тип содержимого
    """
    allowed = grant(expires_at=datetime.now(UTC) + timedelta(hours=1))
    token = WatchTokens(KEY).sign(allowed)
    with watch_client([]) as client:
        page = client.get(f"/watch/{token}")
        file = client.get(f"/watch/{token}/file")
    assert page.headers["x-content-type-options"] == "nosniff"
    assert file.headers["x-content-type-options"] == "nosniff"


def test_not_ready_video_is_downloaded_from_source():
    """
    Видео без версии для браузера отдаётся исходником для VLC, без плеера на странице
    """
    seen: list[httpx.Request] = []
    allowed = grant(video=False, expires_at=datetime.now(UTC) + timedelta(hours=1))
    token = WatchTokens(KEY).sign(allowed)
    with watch_client(seen) as client:
        page = client.get(f"/watch/{token}")
        client.get(f"/watch/{token}/file")
    assert "<video" not in page.text and "Скачать файл" in page.text
    assert seen[0].url.path.endswith("/content")


def test_watch_refuses_bad_links():
    """
    Без действующей подписи сервис отвечает 404 и не ходит в трекер
    """
    seen: list[httpx.Request] = []
    expired = WatchTokens(KEY).sign(grant(expires_at=datetime.now(UTC) - timedelta(minutes=1)))
    alive = WatchTokens(KEY).sign(grant(expires_at=datetime.now(UTC) + timedelta(hours=1)))
    missing = WatchTokens(KEY).sign(
        grant(media_id="missing", expires_at=datetime.now(UTC) + timedelta(hours=1))
    )
    with watch_client(seen) as client:
        assert client.get(f"/watch/{expired}").status_code == 404
        assert client.get(f"/watch/{expired}/file").status_code == 404
        assert client.get("/watch/garbage/file").status_code == 404
        assert client.get("/docs").status_code == 404
        assert client.get("/health").status_code == 200
        assert seen == []
        assert client.get(f"/watch/{missing}/file").status_code == 404
    with watch_client(seen, key=None) as client:
        assert client.get(f"/watch/{alive}/file").status_code == 404


def test_watch_without_tracker_starts_and_answers_unavailable(monkeypatch):
    """
    Без блока трекера сервис запускается из окружения, а действующая ссылка получает 503
    """
    monkeypatch.setenv("TRACKER_URL", "")
    monkeypatch.setenv("WATCH_LINK_KEY", KEY.decode())
    monkeypatch.delenv("WATCH_LINK_KEY_FILE", raising=False)
    seen: list[httpx.Request] = []
    alive = WatchTokens(KEY).sign(grant(expires_at=datetime.now(UTC) + timedelta(hours=1)))
    with TestClient(app_from_env()) as client:
        assert client.get("/health").status_code == 200
        assert client.get("/watch/garbage/file").status_code == 404
        assert client.get(f"/watch/{alive}").status_code == 503
    with watch_client(seen, tracker_url="") as client:
        file = client.get(f"/watch/{alive}/file")
    assert file.status_code == 503 and file.json() == {"detail": "Трекер не подключён"}
    assert seen == []
