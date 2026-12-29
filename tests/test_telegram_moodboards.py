"""
Проверки мудбордов в боте: папки и картинки страницами, фото и альбомы в папку, дубли,
удалённая папка и клиент сервиса Moodboards
"""

from dataclasses import dataclass, field
from uuid import uuid4

import httpx
import pytest

from services.telegram.contracts import (
    AddedMoodboard,
    Reply,
    SectionUnavailableError,
    TelegramRejected,
)
from services.telegram.files import PHOTO_LIMIT
from services.telegram.main import SECTION_CLIENTS
from services.telegram.moodboards_client import HttpMoodboards
from services.telegram.sections import SectionKey
from tests.test_telegram import SETTINGS, bot, button_with, message, press, section_client
from tests.test_telegram_capture import World, labels
from tests.test_telegram_museum import photo, video

pytestmark = pytest.mark.anyio


@dataclass
class FakeMoodboards:
    """
    Мудборды в памяти: папки по порядку и картинки без повторов
    """

    folders: dict = field(default_factory=dict)
    items: list = field(default_factory=list)
    failing: bool = False

    def folder(self, title):
        folder_id = str(uuid4())
        self.folders[folder_id] = title
        return folder_id

    def fill(self, folder_id, count):
        for number in range(1, count + 1):
            self.put(f"Картинка {number}", "", folder_id, f"{number}".encode())

    def put(self, title, notes, folder_id, content, kind="image/jpeg"):
        board = {"id_": str(uuid4()), "title": title, "notes": notes, "folder_id": folder_id}
        self.items.append(board | {"content": content, "kind": kind})
        return board["id_"]

    def inside(self, folder_id):
        return [item for item in self.items if item["folder_id"] == folder_id]

    async def overview(self):
        return {
            "unfiled": len(self.inside(None)),
            "folders": [
                {"id_": key, "title": title, "boards": len(self.inside(key))}
                for key, title in self.folders.items()
            ],
        }

    async def boards(self, folder_id, skip, limit):
        return self.inside(folder_id)[skip : skip + limit]

    async def image(self, board_id):
        return next((i["content"], i["kind"]) for i in self.items if i["id_"] == board_id)

    async def add(self, title, notes, folder_id, content, content_type):
        if self.failing:
            raise SectionUnavailableError("Мудборды недоступны")
        if folder_id is not None and folder_id not in self.folders:
            return None
        for item in self.items:
            if item["content"] == content:
                return AddedMoodboard(item["id_"], True)
        return AddedMoodboard(self.put(title, notes, folder_id, content))

    async def delete(self, board_id):
        kept = [item for item in self.items if item["id_"] != board_id]
        removed = len(kept) < len(self.items)
        self.items = kept
        return removed


def started(*titles: str):
    """
    Бот с мудбордами, сами мудборды и id папок с такими названиями
    """
    boards = FakeMoodboards()
    folders = [boards.folder(title) for title in titles]
    service, messenger = World(moodboards=boards).bot()
    return service, messenger, boards, folders


async def tap(service, reply: Reply, start: str) -> None:
    """
    Нажать кнопку сообщения по началу подписи
    """
    await service.handle(SETTINGS, press(button_with(reply, start).data))


async def test_folders_and_pictures_are_shown_by_pages():
    """
    Раздел показывает папки с числом картинок, папка — картинки по десять с подписями
    """
    service, messenger, boards, (autumn, _) = started("Осень", "Пустая <1>")
    boards.fill(autumn, 12)
    boards.put("Без места", "", None, b"unfiled")
    await service.handle(SETTINGS, message("🎨 Мудборды"))
    screen = messenger.sent[-1][1]
    assert labels(screen) == ["Осень · 12", "Пустая <1> · 0", "Без папки · 1", "➕ 🎨 Без папки"]

    await tap(service, screen, "Осень")
    assert [item.caption for item in messenger.photos[-1][1]][:2] == [
        "<b>Картинка 1</b>",
        "<b>Картинка 2</b>",
    ]
    page = messenger.sent[-1][1]
    assert page.text == "🎨 <b>Осень</b>: 1–10 из 12"
    await tap(service, page, "Ещё")
    assert [item.content for item in messenger.photos[-1][1]] == [b"11", b"12"]
    last = messenger.sent[-1][1]
    assert "11–12 из 12" in last.text
    assert labels(last) == ["➕ 🎨 Мудборд", "🎨 Все папки"]

    await tap(service, last, "🎨 Все")
    assert labels(messenger.edited[-1][1]) == labels(screen)
    await tap(service, screen, "Пустая")
    assert messenger.sent[-1][1].text == "🎨 <b>Пустая &lt;1&gt;</b>: картинок пока нет"
    boards.folders.clear()
    await tap(service, screen, "Осень")
    assert messenger.answers[-1] == "Этой папки больше нет"


async def test_heavy_gif_and_rejected_pictures_go_as_files():
    """
    Тяжёлая картинка и GIF уходят файлом; если Telegram отклонил альбом — файлами все
    """
    service, messenger, boards, (folder,) = started("Осень")
    boards.put("Обычная", "", folder, b"small")
    boards.put("Тяжёлая", "", folder, b"x" * (PHOTO_LIMIT + 1))
    boards.put("Живая", "", folder, b"gif", "image/gif")
    await service.handle(SETTINGS, message("/moodboards"))
    screen = messenger.sent[-1][1]
    await tap(service, screen, "Осень")
    assert [item.content for item in messenger.photos[-1][1]] == [b"small"]
    assert [upload.caption for _, upload, _ in messenger.files] == [
        "<b>Тяжёлая</b>",
        "<b>Живая</b>",
    ]
    assert messenger.files[-1][1].file_name.endswith(".gif")

    async def reject(token, chat_id, photos):
        raise TelegramRejected("Telegram отказал")

    messenger.send_photos = reject
    messenger.files.clear()
    await tap(service, screen, "Осень")
    assert len(messenger.files) == 3 and "1–3 из 3" in messenger.sent[-1][1].text


async def test_photo_goes_to_opened_folder_and_can_be_removed():
    """
    «➕ Мудборд» в папке: первая строка подписи — название, остальное — заметки; повтор
    той же картинки не создаёт дубль, а «Убрать» удаляет только новый мудборд
    """
    service, messenger, boards, (folder,) = started("Осень")
    await service.handle(SETTINGS, message("/moodboards"))
    await tap(service, messenger.sent[-1][1], "Осень")
    page = messenger.sent[-1][1]
    await tap(service, page, "➕")
    assert "пришли фото или альбом" in messenger.sent[-1][1].text
    await service.handle(SETTINGS, video("v-1"))
    assert messenger.sent[-1][1].text.startswith("В мудборды кладутся только фото")
    await service.handle(SETTINGS, photo("a-1", "Листья\nтёплые тона"))
    (board,) = boards.inside(folder)
    assert (board["title"], board["notes"]) == ("Листья", "тёплые тона")
    saved = messenger.sent[-1][1]
    assert "в папке «Осень»:\n<b>Листья</b>" in saved.text
    assert labels(saved) == ["🗑 Убрать", "Открыть папку"]

    await tap(service, page, "➕")
    await service.handle(SETTINGS, photo("a-1"))
    repeated = messenger.sent[-1][1]
    assert repeated.text.startswith("Уже есть в мудбордах: 1")
    assert labels(repeated) == ["Открыть папку"] and len(boards.items) == 1

    await tap(service, saved, "🗑")
    assert boards.items == [] and "Убрано" in messenger.edited[-1][1].text
    await tap(service, saved, "🗑")
    assert messenger.answers[-1] == "Этого мудборда больше нет"


async def test_album_becomes_boards_of_one_folder():
    """
    Каждое фото альбома — отдельный мудборд папки с общим названием; о видео и повторе
    картинки бот говорит, об остальных фото — нет
    """
    service, messenger, boards, (folder,) = started("Осень")
    await service.handle(SETTINGS, message("/moodboards"))
    await tap(service, messenger.sent[-1][1], "Осень")
    await tap(service, messenger.sent[-1][1], "➕")
    await service.handle(SETTINGS, photo("a-1", "Листья", group="g"))
    replies = len(messenger.sent)
    await service.handle(SETTINGS, photo("a-2", group="g"))
    assert len(messenger.sent) == replies
    assert labels(messenger.sent[-1][1]) == ["Открыть папку"]
    await service.handle(SETTINGS, photo("a-1", group="g"))
    assert messenger.sent[-1][1].text.startswith("Уже есть в мудбордах: 1")
    await service.handle(SETTINGS, video("a-3", group="g"))
    assert messenger.sent[-1][1].text.startswith("Видео пропущено: 1")
    assert [item["title"] for item in boards.inside(folder)] == ["Листья", "Листья"]


async def test_bare_photos_wait_for_folder_and_survive_failure():
    """
    Фото без цели: бот спрашивает папку, после сбоя та же кнопка срабатывает снова, а
    опоздавшие фото альбома ложатся туда же
    """
    service, messenger, boards, (folder, _) = started("Осень", "Зима")
    await service.handle(SETTINGS, photo("b-1", group="g"))
    await service.handle(SETTINGS, photo("b-2", group="g"))
    await tap(service, messenger.sent[-1][1], "🎨 В мудборды")
    choice = messenger.edited[-1][1]
    assert labels(choice) == ["Осень", "Зима", "Без папки", "✖️ Отмена"]

    boards.failing = True
    await tap(service, choice, "Осень")
    assert messenger.answers[-1] == "⚠️ Мудборды недоступны" and boards.items == []
    boards.failing = False
    await tap(service, choice, "Осень")
    assert "<b>Осень</b> · фото: 2" in messenger.edited[-1][1].text
    await service.handle(SETTINGS, photo("b-3", group="g"))
    assert len(boards.inside(folder)) == 3
    await tap(service, choice, "Зима")
    assert messenger.edited[-1][1].text == "Фото уже не найти: пришли его ещё раз"


async def test_video_in_bare_album_is_reported():
    """
    Фото и видео без цели: фото сохраняется, о пропущенном видео бот говорит
    """
    service, messenger, boards, _ = started("Осень")
    await service.handle(SETTINGS, photo("m-1", group="g"))
    await service.handle(SETTINGS, video("m-2", group="g"))
    await tap(service, messenger.sent[-1][1], "🎨")
    await tap(service, messenger.edited[-1][1], "Осень")
    text = messenger.edited[-1][1].text
    assert "Добавлено в мудборды" in text and "Видео пропущено: 1" in text
    assert len(boards.items) == 1


async def test_deleted_folder_offers_choice_again():
    """
    Папку удалили, пока бот ждал: фото не теряется, бот предлагает другую папку
    """
    service, messenger, boards, (folder, winter) = started("Осень", "Зима")
    await service.handle(SETTINGS, message("/moodboards"))
    await tap(service, messenger.sent[-1][1], "Осень")
    page = messenger.sent[-1][1]
    await tap(service, page, "➕")
    del boards.folders[folder]
    await service.handle(SETTINGS, photo("c-1", "Снег"))
    choice = messenger.sent[-1][1]
    assert choice.text.startswith("Этой папки больше нет")
    await tap(service, choice, "Зима")
    assert [item["title"] for item in boards.inside(winter)] == ["Снег"]
    await tap(service, page, "➕")
    assert messenger.answers[-1] == "⚠️ Этой папки больше нет"


async def test_without_folders_photo_is_saved_at_once():
    """
    Папок нет: фото сразу ложится без папки, и вопрос не задаётся
    """
    service, messenger, boards, _ = started()
    await service.handle(SETTINGS, photo("d-1"))
    await tap(service, messenger.sent[-1][1], "🎨")
    assert [item["title"] for item in boards.inside(None)] == ["Без названия"]
    assert "Добавлено в мудборды, без папки" in messenger.edited[-1][1].text


async def test_moodboards_are_hidden_without_address():
    """
    Без адреса раздела нет в меню и среди мест для фото, команда отвечает отказом
    """
    service, messenger = bot()
    await service.handle(SETTINGS, message("/moodboards"))
    assert messenger.sent[-1][1].text == "⚠️ Мудборды не подключены к боту"
    service, messenger = World().bot()
    await service.handle(SETTINGS, message("/start"))
    assert "🎨 Мудборды" not in [label for row in messenger.sent[-1][1].menu for label in row]
    await service.handle(SETTINGS, photo("e-1"))
    assert "🎨 В мудборды" not in labels(messenger.sent[-1][1])
    assert SECTION_CLIENTS[SectionKey.MOODBOARDS] == ("MOODBOARDS_URL", HttpMoodboards)


async def test_moodboards_client_requests():
    """
    Клиент: страницы по курсору, папка и «без папки», новый мудборд, дубль и нет папки
    """
    seen = []
    pages = {
        None: {
            "items": [{"id_": "1", "title": "а"}, {"id_": "2", "title": "б"}],
            "next_cursor": "n",
        },
        "n": {"items": [{"id_": "3", "title": "в"}], "next_cursor": None},
    }
    answers = iter(
        [
            httpx.Response(201, json={"id": "new", "duplicate": False}),
            httpx.Response(200, json={"id": "old", "duplicate": True}),
            httpx.Response(404, json={"detail": "нет"}),
        ]
    )

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        path = request.url.path
        if path == "/moodboards/boards" and request.method == "GET":
            return httpx.Response(200, json=pages[request.url.params.get("cursor")])
        if path == "/moodboards/boards":
            return next(answers)
        routes = {
            "/moodboards/folders": {"total": 0, "unfiled": 0, "folders": []},
            "/moodboards/boards/bulk-delete": {"deleted": 1},
        }
        if path in routes:
            return httpx.Response(200, json=routes[path])
        return httpx.Response(200, content=b"png", headers={"content-type": "image/png"})

    client, http = section_client(handler, HttpMoodboards)
    async with http:
        assert [item["id_"] for item in await client.boards("f", 1, 2)] == ["2", "3"]
        assert seen[0].url.params["folder_id"] == "f" and "unfiled" not in seen[0].url.params
        assert [item["id_"] for item in await client.boards(None, 0, 1)] == ["1"]
        assert seen[-1].url.params["unfiled"] == "true"
        assert (await client.overview())["folders"] == []
        assert await client.image("1") == (b"png", "image/png")
        assert await client.add("а", "", "f", b"1", "image/jpeg") == AddedMoodboard("new")
        assert b'name="folder_id"' in seen[-1].content
        assert await client.add("а", "", None, b"1", "image/jpeg") == AddedMoodboard("old", True)
        assert b'name="folder_id"' not in seen[-1].content
        assert await client.add("а", "", "x", b"1", "image/jpeg") is None
        assert await client.delete("1")
    client, http = section_client(lambda request: httpx.Response(200, json={}), HttpMoodboards)
    async with http:
        with pytest.raises(SectionUnavailableError):
            await client.overview()
