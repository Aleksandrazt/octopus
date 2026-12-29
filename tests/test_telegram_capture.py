"""
Проверки быстрой записи через бота: первое слово, выбор раздела, место в планах и «Не туда»
"""

import json
from dataclasses import dataclass, field
from datetime import timedelta
from uuid import uuid4

import httpx
import pytest

from services.telegram.callbacks import Action, Callback, pack_id, pack_place
from services.telegram.capture import Capture, Destination, route
from services.telegram.contracts import (
    Incoming,
    Place,
    PlanAdded,
    Reply,
    SectionUnavailableError,
)
from services.telegram.destinations import RoadmapDestination, destinations
from services.telegram.diary_client import HttpDiary
from services.telegram.roadmap_client import HttpRoadmap
from services.telegram.sections import Sections
from services.telegram.telegram_client import parse_update
from services.telegram.tracker_client import HttpTracker
from services.telegram.wishlist_client import HttpWishlist
from tests.test_telegram import (
    SETTINGS,
    TODAY,
    FakeNotes,
    FakePlanner,
    FakeTracker,
    bot,
    button_with,
    message,
    press,
    section_client,
)

pytestmark = pytest.mark.anyio


@dataclass
class FakeWishlist:
    """
    Покупки в памяти
    """

    items: dict = field(default_factory=dict)

    async def add(self, title, description):
        item_id = str(uuid4())
        self.items[item_id] = {"id_": item_id, "title": title, "description": description}
        return item_id

    async def planned(self, limit):
        return list(self.items.values())[::-1][:limit]

    async def item(self, item_id):
        return self.items.get(item_id)

    async def delete(self, item_id):
        return self.items.pop(item_id, None) is not None


@dataclass
class FakeDiary:
    """
    Дневник в памяти
    """

    entries: dict = field(default_factory=dict)

    async def add(self, day, text):
        entry_id = str(uuid4())
        self.entries[entry_id] = {
            "id_": entry_id,
            "entry_date": day,
            "title": None,
            "text": text or None,
            "photos": [],
        }
        return entry_id

    async def recent(self, limit):
        return list(self.entries.values())[::-1][:limit]

    async def attach(self, entry_id, content, content_type, caption):
        if entry_id not in self.entries:
            return False
        self.entries[entry_id]["photos"].append(content)
        return True

    async def entry(self, entry_id):
        return self.entries.get(entry_id)

    async def delete(self, entry_id):
        return self.entries.pop(entry_id, None) is not None


@dataclass
class FakeRoadmap:
    """
    Планы в памяти: ключ сервиса — его название, id проекта — название и свои части
    """

    sections: dict = field(default_factory=lambda: {"telegram": "Telegram", "tracker": "Трекер"})
    items: dict = field(default_factory=dict)
    projects: dict = field(default_factory=dict)

    async def places(self, parent=None):
        if parent is not None:
            if parent not in self.projects:
                raise SectionUnavailableError("Проекта больше нет")
            _, parts = self.projects[parent]
            return [Place(parent, "Общее"), *(Place(key, title) for key, title in parts.items())]
        projects = [
            Place(key, f"📁 {name}", nested=bool(parts))
            for key, (name, parts) in self.projects.items()
        ]
        return projects + [Place(key, title) for key, title in self.sections.items()]

    async def add(self, area, text, kind="plan"):
        item_id = str(uuid4())
        self.items[item_id] = (area, text) if kind == "plan" else (area, text, kind)
        return item_id

    async def item_text(self, item_id):
        return self.items[item_id][1] if item_id in self.items else None

    async def delete(self, item_id):
        return self.items.pop(item_id, None) is not None


@dataclass
class FakePublications:
    """
    Публикации в памяти: заготовки постов с картинками, цитатами и планом
    """

    drafts: dict = field(default_factory=dict)
    plan_limit: int = 200

    async def create(self, title, text):
        publication_id = str(uuid4())
        self.drafts[publication_id] = {
            "id_": publication_id,
            "title": title,
            "text": text,
            "status": "draft",
            "illustrations": [],
            "quotes": [],
            "plan": [],
        }
        return publication_id

    async def recent(self, limit):
        return list(reversed(self.drafts.values()))[:limit]

    async def add_illustration(self, publication_id, content, content_type, caption):
        if (publication := self.drafts.get(publication_id)) is None:
            return False
        publication["illustrations"].append({"content": content, "caption": caption})
        return True

    async def add_quote(self, publication_id, text, source):
        if (publication := self.drafts.get(publication_id)) is None:
            return False
        publication["quotes"].append({"text": text, "source": source})
        return True

    async def add_plan_point(self, publication_id, text):
        if (publication := self.drafts.get(publication_id)) is None:
            return PlanAdded.GONE
        if len(publication["plan"]) >= self.plan_limit:
            return PlanAdded.FULL
        publication["plan"].append({"text": text, "done": False})
        return PlanAdded.ADDED

    async def publication(self, publication_id):
        return self.drafts.get(publication_id)

    async def delete(self, publication_id):
        return self.drafts.pop(publication_id, None) is not None


@dataclass
class FakeMuseum:
    """
    Личный музей в памяти: работы с изображениями и залы
    """

    works: dict = field(default_factory=dict)
    rooms: dict = field(default_factory=lambda: {str(uuid4()): "Ван Гог", str(uuid4()): "Ночь"})
    hung: list = field(default_factory=list)
    failing_upload: bool = False

    async def daily(self, day):
        return next((work for work in self.works.values() if work["images"]), None)

    async def random(self, exclude):
        shown = [w for w in self.works.values() if w["images"] and w["id_"] != exclude]
        return shown[-1] if shown else await self.daily(None)

    async def work(self, work_id):
        return self.works.get(work_id)

    async def create(self, fields):
        work_id = str(uuid4())
        self.works[work_id] = {
            "id_": work_id,
            "kind": "painting",
            "images": [],
            "hall_ids": [],
            **fields,
        }
        return work_id

    async def add_image(self, work_id, content, content_type):
        if self.failing_upload:
            raise SectionUnavailableError("Музей недоступен")
        if work_id not in self.works:
            return False
        images = self.works[work_id]["images"]
        images.append({"id_": str(uuid4()), "position": len(images), "content": content})
        return True

    async def image(self, image_id):
        for work in self.works.values():
            for image in work["images"]:
                if image["id_"] == image_id:
                    return image["content"], "image/jpeg"
        raise SectionUnavailableError("Нет изображения")

    async def halls(self):
        return [Place(hall_id, title) for hall_id, title in self.rooms.items()]

    async def hang(self, hall_id, work_id):
        if hall_id not in self.rooms or work_id not in self.works:
            return False
        self.hung.append((hall_id, work_id))
        self.works[work_id]["hall_ids"].append(hall_id)
        return True

    async def delete(self, work_id):
        return self.works.pop(work_id, None) is not None


@dataclass
class FakeCare:
    """
    Здоровье и уход в памяти: один день ухода, приёмы по времени, рецепты и назначения
    """

    skin: list = field(
        default_factory=lambda: [
            {"period": "morning", "steps": [{"title": "Bioderma"}, {"title": "SPF 30"}]},
            {
                "period": "evening",
                "steps": [{"title": "Bioderma"}, {"title": "ретинол", "accent": True}],
            },
        ]
    )
    doses: list = field(default_factory=list)
    cookbook: dict = field(default_factory=dict)
    orders: dict = field(default_factory=dict)
    failing_upload: bool = False
    days: list = field(default_factory=list)

    async def day(self, day):
        self.days.append(day)
        return {"day": day.isoformat(), "skin": self.skin, "doses": self.doses}

    async def mark(self, medicine_id, day, dose_time, taken):
        for dose in self.doses:
            if dose["medicine_id"] == medicine_id and dose["time"] == dose_time.isoformat():
                dose["taken"] = taken
                return True
        return False

    async def recipes(self):
        return [Place(recipe_id, recipe["title"]) for recipe_id, recipe in self.cookbook.items()]

    async def recipe(self, recipe_id):
        return self.cookbook.get(recipe_id)

    async def prescriptions(self, limit):
        ordered = sorted(self.orders.values(), key=lambda o: o["issued_on"], reverse=True)
        return ordered[:limit]

    async def prescription(self, prescription_id):
        return self.orders.get(prescription_id)

    async def add_prescription(self, fields):
        prescription_id = str(uuid4())
        self.orders[prescription_id] = {"id_": prescription_id, "images": [], **fields}
        return prescription_id

    async def add_prescription_image(self, prescription_id, content, content_type):
        if self.failing_upload:
            raise SectionUnavailableError("Здоровье и уход недоступен")
        if prescription_id not in self.orders:
            return False
        image = {"id_": str(uuid4()), "content": content}
        self.orders[prescription_id]["images"].append(image)
        return True

    async def prescription_image(self, image_id):
        for order in self.orders.values():
            for image in order["images"]:
                if image["id_"] == image_id:
                    return image["content"], "image/jpeg"
        raise SectionUnavailableError("Нет фото")

    async def delete_prescription(self, prescription_id):
        return self.orders.pop(prescription_id, None) is not None


@dataclass
class World:
    """
    Все разделы бота в памяти
    """

    notes: FakeNotes = field(default_factory=FakeNotes)
    tracker: FakeTracker = field(default_factory=FakeTracker)
    wishlist: FakeWishlist = field(default_factory=FakeWishlist)
    diary: FakeDiary = field(default_factory=FakeDiary)
    planner: FakePlanner = field(default_factory=FakePlanner)
    roadmap: FakeRoadmap = field(default_factory=FakeRoadmap)
    museum: FakeMuseum = field(default_factory=FakeMuseum)
    care: FakeCare = field(default_factory=FakeCare)
    publications: FakePublications = field(default_factory=FakePublications)
    # Мудборды подключают только их собственные проверки
    moodboards: object | None = None

    today: list = field(default_factory=lambda: [TODAY])

    def bot(self):
        """
        Бот, которому подключены все разделы быстрой записи; день меняется через today
        """
        sections = Sections(
            self.tracker,
            self.notes,
            self.wishlist,
            self.diary,
            self.planner,
            self.roadmap,
            self.museum,
            self.care,
            self.publications,
            self.moodboards,
        )
        registry = destinations(sections, lambda: self.today[0], "Europe/Moscow")
        return bot(
            planner=self.planner,
            tracker=self.tracker,
            notes=self.notes,
            destinations=registry,
            wishlist=self.wishlist,
            diary=self.diary,
            roadmap=self.roadmap,
            museum=self.museum,
            care=self.care,
            publications=self.publications,
            moodboards=self.moodboards,
        )


def labels(reply: Reply) -> list[str]:
    """
    Подписи всех кнопок сообщения
    """
    return [button.text for row in reply.buttons for button in row]


def test_first_word_chooses_section_only_with_text_after_it():
    """
    Знакомое первое слово уводит в раздел, регистр и знаки после него не мешают
    """
    assert route("Фильм Дюна, посоветовала Маша") == (Destination.MOVIE, "Дюна, посоветовала Маша")
    assert route("книга: Мастер и Маргарита") == (Destination.BOOK, "Мастер и Маргарита")
    assert route("Купить — кроссовки") == (Destination.PURCHASE, "кроссовки")
    assert route("План бот понимает голосовые") == (Destination.ROADMAP, "бот понимает голосовые")
    assert route("Фильм") == (None, "Фильм")
    assert route("Позвонить маме") == (None, "Позвонить маме")


def test_capture_splits_title_details_and_who_recommended():
    """
    Название до первой запятой или тире, остальное — подробности, «посоветовала Маша» — кто
    """
    capture = Capture.parse("Дюна, посоветовала Маша. Смотреть в кино")
    assert (capture.title, capture.details, capture.recommended_by) == (
        "Дюна",
        "посоветовала Маша. Смотреть в кино",
        "Маша",
    )
    assert Capture.parse("Тьма — советует Петя Иванов").recommended_by == "Петя Иванов"
    assert Capture.parse("Кроссовки").details is None
    assert len(Capture.parse("а" * 300).title) == 200


async def test_first_word_puts_movie_into_tracker_and_undo_returns_it_to_inbox():
    """
    «Фильм …» сразу становится позицией «Хочу»; «Не туда» возвращает текст во «Входящие»
    и предлагает разделы, повторное нажатие отвечает, что записи уже нет
    """
    world = World()
    service, messenger = world.bot()
    await service.handle(SETTINGS, message("Фильм Дюна, посоветовала Маша"))
    ((item_id, item),) = world.tracker.items.items()
    assert item == {
        "id_": item_id,
        "kind": "movie",
        "title": "Дюна",
        "status": "planned",
        "comment": "посоветовала Маша",
        "recommended_by": "Маша",
    }
    saved = messenger.sent[0][1]
    assert "Добавлено в трекер, «Хочу» · 🎬 Фильм" in saved.text and "<b>Дюна</b>" in saved.text
    assert labels(saved) == ["↩️ Не туда", "Открыть"]
    assert button_with(saved, "Открыть").data == Callback(Action.ITEM, (pack_id(item_id),)).pack()
    assert world.notes.notes == {}

    undo = button_with(saved, "↩️").data
    await service.handle(SETTINGS, press(undo))
    assert world.tracker.items == {}
    ((note_id, note),) = world.notes.notes.items()
    assert note["body"] == "Дюна, посоветовала Маша"
    chooser = messenger.edited[-1][1]
    assert chooser.text.startswith("↩️ Снова во «Входящих»") and "Куда положить?" in chooser.text
    assert messenger.answers[-1] == "↩️ Снова во «Входящих»"

    await service.handle(SETTINGS, press(undo))
    assert messenger.answers[-1] == "Этой записи больше нет"
    assert list(world.notes.notes) == [note_id]


async def test_plain_text_waits_in_inbox_and_buttons_move_it_to_sections():
    """
    Текст без ключевого слова ждёт во «Входящих» с кнопками всех разделов; кнопка
    кладёт его в раздел и убирает из «Входящих», повторное нажатие ничего не дублирует
    """
    world = World()
    service, messenger = world.bot()
    await service.handle(SETTINGS, message("Кроссовки для бега, до 10 тысяч #спорт"))
    chooser = messenger.sent[0][1]
    assert chooser.text.startswith("📥 Сохранено во «Входящие»")
    assert labels(chooser) == [
        "🎬 Фильм",
        "📺 Сериал",
        "🍥 Аниме",
        "🧸 Мультфильм",
        "📚 Книга",
        "🎧 Аудиокнига",
        "🎮 Игра",
        "💡 Идея",
        "🎯 Цель",
        "🛒 Покупка",
        "📔 Дневник",
        "📅 Дело на сегодня",
        "🧭 План развития",
        "🐞 Баг",
        "🖼 Музей",
        "🩺 Назначение",
        "✍️ Пост",
        "📝 Оставить заметкой",
    ]
    (note,) = world.notes.notes.values()
    assert note["tags"] == ["спорт"]

    purchase = button_with(chooser, "🛒").data
    await service.handle(SETTINGS, press(purchase))
    (wish,) = world.wishlist.items.values()
    assert (wish["title"], wish["description"]) == ("Кроссовки для бега", "до 10 тысяч #спорт")
    assert world.notes.notes == {}
    assert "Добавлено в покупки" in messenger.edited[-1][1].text
    assert labels(messenger.edited[-1][1]) == ["↩️ Не туда"]
    assert messenger.answers[-1] == "Готово"

    await service.handle(SETTINGS, press(purchase))
    assert messenger.answers[-1] == "Этой заметки больше нет"
    assert len(world.wishlist.items) == 1


async def test_diary_day_plan_and_idea_from_inbox_buttons():
    """
    Дневник получает запись за сегодня, план дня — дело с подробностями в заметке,
    идея становится записью вида «идея»; «Не туда» у дела возвращает его во «Входящие»
    """
    world = World()
    service, messenger = world.bot()
    for text, emoji in (
        ("Сегодня гуляли в парке", "📔"),
        ("Позвонить в банк, про карту", "📅"),
        ("Бот для рецептов", "💡"),
    ):
        await service.handle(SETTINGS, message(text))
        await service.handle(SETTINGS, press(button_with(messenger.sent[-1][1], emoji).data))
    (entry,) = world.diary.entries.values()
    assert (entry["entry_date"], entry["text"]) == (TODAY, "Сегодня гуляли в парке")
    (item,) = world.planner.items.values()
    assert (item["day"], item["title"], item["notes"]) == (TODAY, "Позвонить в банк", "про карту")
    (idea,) = world.notes.notes.values()
    assert (idea["kind"], idea["body"]) == ("idea", "Бот для рецептов")
    assert button_with(messenger.edited[-1][1], "Открыть").data.startswith(f"{Action.NOTE}:")

    undo = Callback(Action.UNDO, (Destination.DAY.value, pack_id(item["id_"]))).pack()
    await service.handle(SETTINGS, press(undo))
    assert world.planner.items == {}
    assert any(note["body"] == "Позвонить в банк, про карту" for note in world.notes.notes.values())


async def test_post_draft_from_inbox_button_keyword_and_undo():
    """
    «✍️ Пост» делает из записи заготовку поста с абзацами и убирает её из «Входящих»;
    «Пост …» создаёт заготовку сразу, а «Не туда» возвращает текст без разметки
    """
    world = World()
    service, messenger = world.bot()
    await service.handle(SETTINGS, message("Как я начала бегать\n\nПервый месяц <тяжело> #спорт"))
    await service.handle(SETTINGS, press(button_with(messenger.sent[-1][1], "✍️").data))
    (draft,) = world.publications.drafts.values()
    assert draft["title"] == "Как я начала бегать"
    assert draft["text"] == "<p>Как я начала бегать</p><p>Первый месяц &lt;тяжело&gt; #спорт</p>"
    assert world.notes.notes == {}
    assert "Добавлено в публикации заготовкой поста" in messenger.edited[-1][1].text

    await service.handle(SETTINGS, press(button_with(messenger.edited[-1][1], "↩️").data))
    assert world.publications.drafts == {}
    (note,) = world.notes.notes.values()
    assert note["body"] == "Как я начала бегать\n\nПервый месяц <тяжело> #спорт"

    await service.handle(SETTINGS, message("Пост о том, зачем мне бот"))
    (draft,) = world.publications.drafts.values()
    assert draft["title"] == "о том, зачем мне бот"
    assert draft["text"] == "<p>о том, зачем мне бот</p>"


async def test_roadmap_asks_for_area_and_keeps_text_until_chosen():
    """
    «План …» сохраняется во «Входящие» и спрашивает сервис; выбор кладёт пункт в его
    план, «Назад» возвращает к выбору раздела
    """
    world = World()
    service, messenger = world.bot()
    await service.handle(SETTINGS, message("План бот понимает голосовые"))
    (note_id,) = world.notes.notes
    places = messenger.sent[0][1]
    assert places.text.startswith("🧭 План развития: куда именно?")
    assert labels(places) == ["Telegram", "Трекер", "↩️ Назад"]

    await service.handle(SETTINGS, press(button_with(places, "↩️").data))
    assert "Куда положить?" in messenger.edited[-1][1].text

    await service.handle(SETTINGS, press(button_with(places, "Telegram").data))
    ((item_id, (area, text)),) = world.roadmap.items.items()
    assert (area, text) == ("telegram", "бот понимает голосовые")
    assert note_id not in world.notes.notes
    assert "Добавлено в планы развития" in messenger.edited[-1][1].text

    await service.handle(SETTINGS, press(button_with(messenger.edited[-1][1], "↩️").data))
    assert world.roadmap.items == {}
    assert [note["body"] for note in world.notes.notes.values()] == ["бот понимает голосовые"]


async def test_section_buttons_from_note_card_and_unconnected_sections():
    """
    Карточка заметки открывает выбор раздела; кнопка раздела, которого нет у бота,
    и испорченный код раздела отвечают понятно
    """
    notes = FakeNotes()
    registry = destinations(Sections(notes=notes), lambda: TODAY, "Europe/Moscow")
    service, messenger = bot(notes=notes, destinations=registry)
    note_id = await notes.create("Пробежать полумарафон", [])
    await service.handle(SETTINGS, press(Callback(Action.NOTE, (pack_id(note_id),)).pack()))
    card = messenger.edited[-1][1]
    await service.handle(SETTINGS, press(button_with(card, "📂").data))
    assert labels(messenger.edited[-1][1]) == ["💡 Идея", "🎯 Цель", "📝 Оставить заметкой"]

    movie = Callback(Action.MOVE, (pack_id(note_id), Destination.MOVIE.value)).pack()
    await service.handle(SETTINGS, press(movie))
    assert messenger.answers[-1] == "⚠️ Этот раздел не подключён к боту"
    await service.handle(SETTINGS, press(f"{Action.MOVE}:{pack_id(note_id)}:zz"))
    assert messenger.answers[-1] == "Кнопка устарела, запроси данные заново"
    assert note_id in notes.notes


async def test_first_word_works_without_inbox_and_voice_gets_hint():
    """
    Без заметок первое слово всё равно кладёт запись в раздел, а прочий текст — помощь;
    на голосовое бот подсказывает, как прислать текст
    """
    tracker = FakeTracker()
    registry = destinations(Sections(tracker=tracker), lambda: TODAY, "Europe/Moscow")
    service, messenger = bot(tracker=tracker, destinations=registry)
    await service.handle(SETTINGS, message("Книга Мастер и Маргарита"))
    (item,) = tracker.items.values()
    assert (item["kind"], item["title"]) == ("book", "Мастер и Маргарита")
    await service.handle(SETTINGS, message("просто текст"))
    assert "Кнопки под полем ввода — это разделы" in messenger.sent[-1][1].text

    await service.handle(SETTINGS, Incoming(3, 1001, 1001, True, voice=True, message_id=9))
    assert "Голосовые я не слышу" in messenger.sent[-1][1].text
    update = {
        "update_id": 4,
        "message": {"message_id": 1, "from": {"id": 1}, "chat": {"id": 1, "type": "private"}},
    }
    update["message"]["voice"] = {"file_id": "x", "duration": 3}
    assert parse_update(update).voice is True


def test_registry_lists_only_connected_sections():
    """
    Ненастроенные разделы не попадают в кнопки
    """
    assert list(destinations(Sections(), lambda: TODAY, "Europe/Moscow")) == []
    registry = destinations(
        Sections(wishlist=FakeWishlist(), roadmap=FakeRoadmap()), lambda: TODAY, "Europe/Moscow"
    )
    assert list(registry) == [Destination.PURCHASE, Destination.ROADMAP, Destination.BUG]


async def test_section_clients_create_read_and_delete():
    """
    Клиенты трекера, покупок, дневника и планов: создание, чтение, удаление;
    нет записи — None или False
    """
    record_id = str(uuid4())
    seen = []
    roadmap = {
        "areas": [{"area": "telegram", "title": "Telegram"}],
        "tasks": [],
    }

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        path = request.url.path
        if path.endswith("/bulk-delete"):
            return httpx.Response(200, json={"deleted": len(json.loads(request.content))})
        if path == "/roadmap":
            return httpx.Response(200, json=roadmap)
        if path == "/roadmap/projects":
            return httpx.Response(200, json={"projects": []})
        if request.method == "POST":
            return httpx.Response(201, json={"id": record_id})
        if record_id not in path:
            return httpx.Response(404, json={"detail": "нет"})
        return httpx.Response(200, json={"id_": record_id, "title": "x", "text": "Голос"})

    tracker, tracker_http = section_client(handler, HttpTracker)
    wishlist, wishlist_http = section_client(handler, HttpWishlist)
    diary, diary_http = section_client(handler, HttpDiary)
    plans, plans_http = section_client(handler, HttpRoadmap)
    async with tracker_http, wishlist_http, diary_http, plans_http:
        assert await tracker.add({"kind": "movie", "title": "Дюна"}) == record_id
        assert await tracker.delete(record_id) is True
        assert await wishlist.add("Кроссовки", None) == record_id
        assert (await wishlist.item(record_id))["title"] == "x"
        assert await wishlist.item(str(uuid4())) is None
        assert await wishlist.delete(record_id) is True
        assert await diary.add(TODAY, "Гуляли") == record_id
        assert await diary.entry(str(uuid4())) is None
        assert await diary.delete(record_id) is True
        assert await plans.places() == [Place("telegram", "Telegram")]
        assert await plans.add("telegram", "Голос") == record_id
        assert await plans.item_text(record_id) == "Голос"
        assert await plans.item_text(str(uuid4())) is None
        assert await plans.delete(record_id) is True
        assert await plans.delete(str(uuid4())) is False
    bodies = {
        (request.method, request.url.path): request.content and json.loads(request.content)
        for request in seen
    }
    assert bodies[("POST", "/tracker/items")] == {"kind": "movie", "title": "Дюна"}
    assert bodies[("POST", "/tracker/items/bulk-delete")] == [record_id]
    assert bodies[("POST", "/wishlist/items")] == {"title": "Кроссовки"}
    assert bodies[("POST", "/diary/entries")] == {"entry_date": "2026-12-17", "text": "Гуляли"}
    plan = {"kind": "plan", "area": "telegram", "text": "Голос"}
    assert bodies[("POST", "/roadmap/tasks")] == plan


async def test_bug_asks_for_area_and_lands_in_bugs():
    """
    «Баг …» спрашивает сервис, как пункт плана, и кладёт запись в баги этого сервиса
    """
    world = World()
    service, messenger = world.bot()
    await service.handle(SETTINGS, message("Баг не сохраняется группа в кредах"))
    places = messenger.sent[0][1]
    assert places.text.startswith("🐞 Баг: куда именно?")
    await service.handle(SETTINGS, press(button_with(places, "Трекер").data))
    (saved,) = world.roadmap.items.values()
    assert saved == ("tracker", "не сохраняется группа в кредах", "bug")
    assert world.notes.notes == {}


def world_with_projects():
    """
    Бот с проектом «Игра» с частью «Уровни» и проектом «Сайт» без своих частей
    """
    game, site = f"@{uuid4()}", f"@{uuid4()}"
    levels = str(uuid4())
    projects = {game: ("Игра", {levels: "Уровни"}), site: ("Сайт", {})}
    return World(roadmap=FakeRoadmap(projects=projects)), game, site, levels


async def test_bug_goes_into_project_part_and_comes_back():
    """
    «Баг …» предлагает проекты первыми; проект с частями открывает их, «Назад» возвращает
    к списку, выбранная часть получает баг, «Не туда» возвращает текст во «Входящие»
    """
    world, game, _, levels = world_with_projects()
    service, messenger = world.bot()
    await service.handle(SETTINGS, message("Баг герой проваливается"))
    places = messenger.sent[0][1]
    assert labels(places) == ["📁 Игра", "📁 Сайт", "Telegram", "Трекер", "↩️ Назад"]

    await service.handle(SETTINGS, press(button_with(places, "📁 Игра").data))
    parts = messenger.edited[-1][1]
    assert labels(parts) == ["Общее", "Уровни", "↩️ Назад"]
    await service.handle(SETTINGS, press(button_with(parts, "↩️").data))
    assert labels(messenger.edited[-1][1]) == labels(places)

    await service.handle(SETTINGS, press(button_with(parts, "Уровни").data))
    assert list(world.roadmap.items.values()) == [(levels, "герой проваливается", "bug")]
    assert world.notes.notes == {}
    await service.handle(SETTINGS, press(button_with(messenger.edited[-1][1], "↩️").data))
    assert world.roadmap.items == {} and len(world.notes.notes) == 1

    world.roadmap.projects.pop(game)
    (note_id,) = world.notes.notes
    stale = Callback(Action.PLACES, (pack_id(note_id), pack_place(game), Destination.BUG.value))
    await service.handle(SETTINGS, press(stale.pack()))
    assert messenger.answers[-1] == "⚠️ Проекта больше нет"


async def test_plan_goes_straight_into_project_without_parts():
    """
    У проекта без своих частей выбирать нечего: пункт сразу ложится в «Общее»
    """
    world, _, site, _ = world_with_projects()
    service, messenger = world.bot()
    await service.handle(SETTINGS, message("План купить домен"))
    await service.handle(SETTINGS, press(button_with(messenger.sent[0][1], "📁 Сайт").data))
    assert list(world.roadmap.items.values()) == [(site, "купить домен")]


async def test_plans_screen_opens_project_and_adds_into_its_part():
    """
    В «Планах» проект открывает свои части с названием проекта, «➕» ждёт текст пункта
    """
    world, _, _, levels = world_with_projects()
    service, messenger = world.bot()
    await service.handle(SETTINGS, message("/plans"))
    plans = messenger.sent[-1][1]
    assert labels(plans) == ["📁 Игра", "➕ 📁 Сайт", "➕ Telegram", "➕ Трекер"]
    await service.handle(SETTINGS, press(button_with(plans, "📁 Игра").data))
    project = messenger.edited[-1][1]
    assert project.text.startswith("<b>📁 Игра</b>")
    assert labels(project) == ["➕ Общее", "➕ Уровни", "↩️ Все планы"]

    await service.handle(SETTINGS, press(button_with(project, "↩️").data))
    assert labels(messenger.edited[-1][1]) == labels(plans)
    await service.handle(SETTINGS, press(button_with(project, "➕ Уровни").data))
    await service.handle(SETTINGS, message("Второй уровень"))
    assert list(world.roadmap.items.values()) == [(levels, "Второй уровень")]


async def test_roadmap_client_works_with_projects():
    """
    Клиент показывает проекты перед сервисами, находит проект по его части, а пропавший
    проект и часть отклоняет понятной ошибкой
    """
    project, area = str(uuid4()), uuid4()
    general = {"area": "general", "title": "Общее"}
    listed = [
        {"id_": project, "name": "Игра", "areas": [general, {"area": area.hex, "title": "Уровни"}]}
    ]
    sent = []

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/roadmap/projects":
            return httpx.Response(200, json={"projects": listed})
        if request.method == "GET":
            return httpx.Response(200, json={"areas": [general], "tasks": []})
        sent.append(json.loads(request.content))
        if sent[-1].get("project_id") not in (project, None):
            return httpx.Response(404, json={"detail": "Проект не найден"})
        return httpx.Response(201, json={"id": str(uuid4())})

    plans, http = section_client(handler, HttpRoadmap)
    place = f"@{project}"
    async with http:
        assert await plans.places() == [
            Place(place, "📁 Игра", nested=True),
            Place("general", "Общее"),
        ]
        assert await plans.places(place) == [Place(place, "Общее"), Place(area.hex, "Уровни")]
        await plans.add(place, "Сюжет")
        await plans.add(str(area), "Босс", "bug")
        assert sent == [
            {"kind": "plan", "text": "Сюжет", "project_id": project, "area": "general"},
            {"kind": "bug", "text": "Босс", "project_id": project, "area": area.hex},
        ]
        for gone in (f"@{uuid4()}", str(uuid4())):
            with pytest.raises(SectionUnavailableError, match="Этого проекта или его части"):
                await plans.add(gone, "Поздно")
        with pytest.raises(SectionUnavailableError, match="Этого проекта или его части"):
            await plans.places(f"@{uuid4()}")


async def test_empty_roadmap_keeps_text_in_inbox_and_explains():
    """
    Без разделов в планах развития запись остаётся во «Входящих», бот объясняет, что
    выбрать не из чего, а сохранение без раздела — понятная ошибка, а не падение
    """
    world = World(roadmap=FakeRoadmap(sections={}))
    service, messenger = world.bot()
    await service.handle(SETTINGS, message("План бот понимает голосовые"))
    (note,) = world.notes.notes.values()
    reply = messenger.sent[0][1]
    assert "выбрать пока не из чего" in reply.text and labels(reply) == ["↩️ Назад"]
    assert note["body"] == "бот понимает голосовые"

    await service.handle(SETTINGS, message("Что-то без раздела"))
    await service.handle(SETTINGS, press(button_with(messenger.sent[-1][1], "🧭").data))
    assert "выбрать пока не из чего" in messenger.edited[-1][1].text
    with pytest.raises(SectionUnavailableError, match="Выбери сервис"):
        await RoadmapDestination(world.roadmap).save("текст")


async def test_too_long_roadmap_item_is_refused_and_stays_in_inbox():
    """
    Пункт длиннее лимита Roadmap не уходит в сервис, запись остаётся во «Входящих»
    """
    world = World()
    service, messenger = world.bot()
    await service.handle(SETTINGS, message("План " + "а" * 2001))
    await service.handle(SETTINGS, press(button_with(messenger.sent[0][1], "Telegram").data))
    assert messenger.answers[-1].startswith("⚠️ Пункт плана длиннее 2000 символов")
    assert world.roadmap.items == {} and len(world.notes.notes) == 1


async def test_undo_finds_day_plan_item_on_the_next_day():
    """
    «Не туда» у дела помнит его день: на следующий день дело всё равно находится
    """
    world = World()
    service, messenger = world.bot()
    await service.handle(SETTINGS, message("Дело позвонить в банк"))
    undo = button_with(messenger.sent[0][1], "↩️").data
    world.today[0] = TODAY + timedelta(days=1)
    await service.handle(SETTINGS, press(undo))
    assert world.planner.items == {}
    assert [note["body"] for note in world.notes.notes.values()] == ["позвонить в банк"]

    broken = undo.rsplit(":", 1)[0] + ":notaday"
    await service.handle(SETTINGS, press(broken))
    assert messenger.answers[-1] == "Кнопка устарела, запроси данные заново"


async def test_inbox_failure_after_saving_keeps_record_in_both_places():
    """
    Если «Входящие» не удалили запись после сохранения в раздел, пользователь видит
    ошибку, а запись остаётся и в разделе, и во «Входящих»
    """
    world = World()
    service, messenger = world.bot()
    await service.handle(SETTINGS, message("Кроссовки"))

    async def broken_delete(note_id):
        raise SectionUnavailableError("Заметки недоступны")

    world.notes.delete = broken_delete
    await service.handle(SETTINGS, press(button_with(messenger.sent[0][1], "🛒").data))
    assert messenger.answers[-1] == "⚠️ Заметки недоступны"
    assert len(world.wishlist.items) == 1 and len(world.notes.notes) == 1


async def test_roadmap_client_reports_unknown_area():
    """
    Сервис, которого больше нет в планах, — понятная ошибка вместо статуса 422
    """

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(422, json={"detail": "Неизвестный сервис"})

    plans, http = section_client(handler, HttpRoadmap)
    async with http:
        with pytest.raises(SectionUnavailableError, match="Этого сервиса в планах больше нет"):
            await plans.add("gone", "Голос")
