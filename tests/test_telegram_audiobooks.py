"""
Аудиокниги в боте: выдача по главам, закладка, список глав и большие файлы по ссылке
"""

import json
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo

import httpx
import pytest

from services.telegram.audiobook_views import (
    CHAPTER_FILES_LIMIT,
    CHAPTERS_PAGE,
    chapter_from,
    chapter_label,
    chapters_reply,
)
from services.telegram.bot import BotService
from services.telegram.contracts import AudioInfo, BotSettings, Download
from services.telegram.media import UPLOAD_LIMIT
from services.telegram.sections import Sections
from services.telegram.tracker_client import HttpTracker
from services.telegram.views import item_reply
from services.telegram.watch import watch_page
from services.telegram.watch_links import WatchGrant, WatchLinks, WatchTokens
from tests.test_telegram import (
    OWNER,
    SETTINGS,
    TOKEN,
    FakeMessenger,
    FakeTracker,
    bot,
    bot_api,
    press,
    series,
)

pytestmark = pytest.mark.anyio

ZONE = ZoneInfo("Europe/Moscow")


class AudioTracker(FakeTracker):
    """
    Трекер, который отдаёт файлы как MP3
    """

    @asynccontextmanager
    async def media(self, media_id, stream):
        """
        Содержимое файла — его идентификатор
        """
        self.streamed.append((media_id, stream))

        async def chunks():
            yield media_id.encode()

        yield Download("audio/mpeg", chunks())


def audio(chapter: int | None, part: int | None = None, **extra) -> dict:
    """
    Аудиофайл главы
    """
    return {
        "id_": str(uuid4()),
        "kind": "audio",
        "size": 10,
        "file_name": f"{chapter}_{part}.mp3",
        "season": None,
        "episode": chapter,
        "part": part,
        "duration": 90.4,
        **extra,
    }


def audiobook(*files: dict, **extra) -> dict:
    """
    Аудиокнига, которую ещё не начали слушать
    """
    values = {"kind": "audiobook", "title": "Дюна", "progress": None, "progress_total": None}
    following = files[0]["id_"] if files else None
    return series(**(values | {"media": list(files), "next_listen_id": following} | extra))


def texts(rows) -> list[str]:
    """
    Подписи кнопок подряд
    """
    return [entry.text for row in rows for entry in row]


def pressed(rows, start: str):
    """
    Нажатие кнопки, подпись которой начинается с текста
    """
    return press(next(entry.data for row in rows for entry in row if entry.text.startswith(start)))


async def test_book_comes_chapter_by_chapter_with_bookmark():
    """
    Глава из двух файлов приходит целиком, «дальше» ставит закладку и присылает следующую
    """
    files = [audio(1, 1), audio(1, 2), audio(2)]
    item = audiobook(*files)
    service, messenger = bot(tracker=AudioTracker({item["id_"]: item}))

    await service.handle(SETTINGS, pressed(item_reply(item).buttons, "▶️ Слушать: Глава 1"))
    assert [content.decode() for _, _, content in messenger.files] == [
        files[0]["id_"],
        files[1]["id_"],
    ]
    first, second = (upload for _, upload, _ in messenger.files)
    assert first.audio == AudioInfo("Глава 1 · фрагмент 1", "Дюна", 90) and not first.video
    assert texts(first.buttons) == ["✅ Дослушала досюда"]
    assert texts(second.buttons) == ["✅ Дослушала досюда", "⏭ Дослушала, дальше"]

    # Остановиться посреди главы: закладка на первом фрагменте, ничего не присылается
    await service.handle(SETTINGS, pressed(first.buttons, "✅"))
    assert messenger.answers[-1] == "Закладка: Глава 1 · фрагмент 1"
    assert len(messenger.files) == 2
    card = item_reply(item)
    assert "Дослушала до: Глава 1 · фрагмент 1 (файл 1 из 3)" in card.text
    assert texts(card.buttons)[0] == "▶️ Слушать: Глава 1 · фрагмент 2"

    # Двойное нажатие присылает ту же главу, а не проскакивает
    for _ in range(2):
        await service.handle(SETTINGS, pressed(second.buttons, "⏭"))
        assert messenger.files[-1][2].decode() == files[2]["id_"]
    assert item["last_listened_id"] == files[1]["id_"]
    last = messenger.files[-1][1]
    assert texts(last.buttons) == ["✅ Дослушала досюда"]


async def test_chapter_list_opens_where_stopped_and_turns_pages():
    """
    Список открывается на странице закладки, прослушанное отмечено галочкой
    """
    files = [audio(number) for number in range(1, CHAPTERS_PAGE + 6)]
    heard, following = files[CHAPTERS_PAGE], files[CHAPTERS_PAGE + 1]
    item = audiobook(*files, last_listened_id=heard["id_"], next_listen_id=following["id_"])
    service, messenger = bot(tracker=AudioTracker({item["id_"]: item}))

    await service.handle(SETTINGS, pressed(item_reply(item).buttons, "🎧 Главы"))
    page = messenger.edited[-1][1]
    assert "Страница 2 из 2" in page.text
    assert texts(page.buttons)[:2] == ["✅ Глава 21", "▶️ Глава 22"]
    await service.handle(SETTINGS, pressed(page.buttons, "◀️"))
    page = messenger.edited[-1][1]
    assert "Страница 1 из 2" in page.text and texts(page.buttons)[0] == "✅ Глава 1"
    assert "Страница 2 из 2" in chapters_reply(item, 99).text


async def test_paper_book_with_audio_has_no_bookmark():
    """
    У обычной книги аудио можно получить, но закладку не предлагают: прогресс в страницах
    """
    sound = audio(1)
    item = audiobook(sound, kind="book", progress=120, next_listen_id=None)
    service, messenger = bot(tracker=AudioTracker({item["id_"]: item}))
    card = item_reply(item)
    assert not any(text.startswith("▶️ Слушать") for text in texts(card.buttons))
    page = chapters_reply(item)
    await service.handle(SETTINGS, pressed(page.buttons, "▶️ Глава 1"))
    assert messenger.files[-1][1].buttons == []


async def test_unnumbered_file_comes_without_bookmark_buttons():
    """
    Под файлом без номера главы кнопок нет: трекер такую отметку не примет
    """
    item = audiobook(audio(None), audio(1))
    service, messenger = bot(tracker=AudioTracker({item["id_"]: item}))
    await service.handle(SETTINGS, pressed(chapters_reply(item).buttons, "▶️ None_None.mp3"))
    assert messenger.files[-1][1].buttons == []


def test_chapter_labels_and_batches():
    """
    Подписи тома, вступления и файла без номера; длинная глава делится на порции
    """
    assert chapter_label(audio(5, 3, season=2, title="Бал")) == "Том 2 · Глава 5 · фрагмент 3 · Бал"
    assert chapter_label(audio(0)) == "Вступление"
    assert chapter_label(audio(None, file_name="x.mp3")) == "x.mp3"
    files = [audio(1, part) for part in range(1, CHAPTER_FILES_LIMIT + 3)]
    assert len(chapter_from(files, files[0]["id_"])) == CHAPTER_FILES_LIMIT
    assert len(chapter_from(files, files[CHAPTER_FILES_LIMIT]["id_"])) == 2
    assert chapter_from(files, "gone") == []


async def test_big_audio_comes_as_link_with_bookmark_buttons():
    """
    Файл больше 50 МБ приходит ссылкой на плеер вместе с кнопкой закладки
    """
    item = audiobook(audio(1, size=UPLOAD_LIMIT + 1))
    messenger, tokens = FakeMessenger(), WatchTokens(b"key")
    tracker = AudioTracker({item["id_"]: item})
    service = BotService(messenger, Sections(tracker=tracker), ZONE, links=WatchLinks(tokens))
    settings = BotSettings(TOKEN, frozenset({OWNER}), "http://pc:8090")
    await service.handle(settings, pressed(item_reply(item).buttons, "▶️ Слушать"))
    reply = messenger.sent[-1][1]
    assert "Слушать с компьютера" in reply.text and texts(reply.buttons) == ["✅ Дослушала досюда"]
    grant = tokens.verify(reply.text.split("/watch/")[1].split('"')[0])
    assert grant is not None and grant.audio and not grant.video


def test_watch_page_plays_audio():
    """
    На странице просмотра аудио играет обычным плеером, без загрузчика видео
    """
    grant = WatchGrant("id", False, "Дюна", datetime.now(UTC) + timedelta(hours=1), audio=True)
    page = watch_page("http://pc/file", grant, ZONE, ["script.js"])
    assert '<audio src="http://pc/file"' in page and "<video" not in page and "script" not in page


async def test_bot_api_sends_audio_with_player_and_buttons():
    """
    MP3 уходит методом sendAudio с названием главы, книгой и кнопками
    """
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json={"ok": True, "result": {}})

    item = audiobook(audio(1), audio(2))
    service, messenger = bot(tracker=AudioTracker({item["id_"]: item}))
    await service.handle(SETTINGS, pressed(item_reply(item).buttons, "▶️ Слушать"))
    _, upload, _ = messenger.files[0]
    upload.file.seek(0)
    api, http = bot_api(handler)
    async with http:
        await api.send_file(TOKEN, OWNER, upload)
    body = seen[0].content.decode()
    assert seen[0].url.path.endswith("/sendAudio") and 'name="audio"' in body
    assert "Глава 1" in body and "Дюна" in body and "inline_keyboard" in body


async def test_tracker_client_marks_listened():
    """
    Закладка — POST по файлу; удалённый файл даёт False
    """
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append((request.method, request.url.path))
        gone = "gone" in request.url.path
        return httpx.Response(404 if gone else 200, content=json.dumps({"status": "ok"}))

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
        tracker = HttpTracker(http, "http://tracker")
        assert await tracker.mark_listened("m1") is True
        assert await tracker.mark_listened("gone") is False
    assert seen[0] == ("POST", "/tracker/media/m1/listened")
