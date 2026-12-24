"""
Разделы, куда бот кладёт быструю запись: трекер, заметки, покупки, дневник, план дня, планы,
личный музей и заготовки постов
"""

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from typing import Any, Final

from services.common.post_html import html_to_text, text_to_html
from services.telegram.callbacks import Action, pack_day, unpack_day
from services.telegram.capture import Capture, Destination
from services.telegram.contracts import (
    DestinationHandler,
    Diary,
    Museum,
    Notes,
    Place,
    Planner,
    Publications,
    Roadmap,
    Saved,
    SectionUnavailableError,
    Tracker,
    Wishlist,
)
from services.telegram.museum_views import artwork_fields
from services.telegram.notes_views import hashtags, note_heading
from services.telegram.sections import SectionKey, Sections, require
from services.telegram.text import short

PLANNED_STATUS: Final = "planned"
# Заголовок публикации длиннее не принимает сервис Publications
POST_TITLE_LIMIT: Final = 200
# Пункт плана развития длиннее не принимает сервис Roadmap
ROADMAP_TEXT_LIMIT: Final = 2000
NO_ROADMAP_SECTIONS: Final = "Выбери сервис, к которому относится запись"
ROADMAP_TEXT_TOO_LONG: Final = (
    f"Пункт плана длиннее {ROADMAP_TEXT_LIMIT} символов: сократи запись во «Входящих»"
)


class BaseDestination:
    """
    Раздел без выбора места внутри; наследник задаёт подписи, сохранение и возврат
    """

    label: str
    target: str
    needs_place = False
    open_action: Action | None = None

    async def places(self, parent: str | None = None) -> Sequence[Place]:
        """
        Место выбирать не нужно
        """
        return ()


class TrackerDestination(BaseDestination):
    """
    Позиция трекера в статусе «Хочу»: название, комментарий и кто посоветовал
    """

    open_action = Action.ITEM

    def __init__(self, tracker: Tracker, kind: str, label: str) -> None:
        """
        Запомнить трекер, вид позиции и подпись кнопки
        """
        self._tracker = tracker
        self._kind = kind
        self.label = label
        self.target = f"в трекер, «Хочу» · {label}"

    async def save(self, text: str, place_id: str | None = None) -> Saved:
        """
        Добавить позицию: название до первой запятой, остальное — комментарий
        """
        capture = Capture.parse(text)
        fields: dict[str, Any] = {
            "kind": self._kind,
            "title": capture.title,
            "status": PLANNED_STATUS,
        }
        if capture.details:
            fields["comment"] = capture.details
        if capture.recommended_by:
            fields["recommended_by"] = capture.recommended_by
        return Saved(await self._tracker.add(fields), capture.title)

    async def text_of(self, record_id: str, context: Sequence[str] = ()) -> str | None:
        """
        Текст из названия и комментария позиции
        """
        item = await self._tracker.item(record_id)
        return None if item is None else joined(item.get("title"), item.get("comment"))

    async def remove(self, record_id: str) -> bool:
        """
        Удалить позицию
        """
        return await self._tracker.delete(record_id)


class NoteDestination(BaseDestination):
    """
    Идея или цель в заметках; #слова становятся тегами
    """

    open_action = Action.NOTE

    def __init__(self, notes: Notes, kind: str, label: str, target: str) -> None:
        """
        Запомнить заметки, вид записи и подписи
        """
        self._notes = notes
        self._kind = kind
        self.label = label
        self.target = target

    async def save(self, text: str, place_id: str | None = None) -> Saved:
        """
        Создать запись нужного вида
        """
        note_id = await self._notes.create(text, hashtags(text), self._kind)
        return Saved(note_id, note_heading({"body": text}))

    async def text_of(self, record_id: str, context: Sequence[str] = ()) -> str | None:
        """
        Заголовок и текст записи
        """
        note = await self._notes.note(record_id)
        return None if note is None else joined(note.get("title"), note.get("body"))

    async def remove(self, record_id: str) -> bool:
        """
        Удалить запись
        """
        return await self._notes.delete(record_id)


class PurchaseDestination(BaseDestination):
    """
    Планируемая покупка: название и подробности
    """

    label = "🛒 Покупка"
    target = "в покупки"

    def __init__(self, wishlist: Wishlist) -> None:
        """
        Запомнить покупки
        """
        self._wishlist = wishlist

    async def save(self, text: str, place_id: str | None = None) -> Saved:
        """
        Добавить покупку: название до первой запятой, остальное — описание
        """
        capture = Capture.parse(text)
        return Saved(await self._wishlist.add(capture.title, capture.details), capture.title)

    async def text_of(self, record_id: str, context: Sequence[str] = ()) -> str | None:
        """
        Текст из названия и описания покупки
        """
        item = await self._wishlist.item(record_id)
        return None if item is None else joined(item.get("title"), item.get("description"))

    async def remove(self, record_id: str) -> bool:
        """
        Удалить покупку
        """
        return await self._wishlist.delete(record_id)


class DiaryDestination(BaseDestination):
    """
    Запись в дневнике за сегодня
    """

    label = "📔 Дневник"
    target = "в дневник за сегодня"

    def __init__(self, diary: Diary, today: Callable[[], date]) -> None:
        """
        Запомнить дневник и то, как узнать сегодняшнюю дату
        """
        self._diary = diary
        self._today = today

    async def save(self, text: str, place_id: str | None = None) -> Saved:
        """
        Добавить запись с текстом как есть
        """
        return Saved(await self._diary.add(self._today(), text), Capture.parse(text).title)

    async def text_of(self, record_id: str, context: Sequence[str] = ()) -> str | None:
        """
        Заголовок и текст записи дневника
        """
        entry = await self._diary.entry(record_id)
        return None if entry is None else joined(entry.get("title"), entry.get("text"))

    async def remove(self, record_id: str) -> bool:
        """
        Удалить запись
        """
        return await self._diary.delete(record_id)


class DayPlanDestination(BaseDestination):
    """
    Дело в плане на сегодня: название и подробности в заметке дела
    """

    label = "📅 Дело на сегодня"
    target = "в план на сегодня"

    def __init__(self, planner: Planner, today: Callable[[], date], tz: str) -> None:
        """
        Запомнить план дня, сегодняшнюю дату и часовой пояс
        """
        self._planner = planner
        self._today = today
        self._tz = tz

    async def save(self, text: str, place_id: str | None = None) -> Saved:
        """
        Добавить дело в конец дня; местом служит день из кнопки плана, без него — сегодня

        День запоминается для «Не туда».
        """
        capture = Capture.parse(text)
        day = unpack_day(place_id) if place_id else self._today()
        item_id = await self._planner.add_item(day, capture.title, capture.details)
        return Saved(item_id, capture.title, (pack_day(day),))

    async def text_of(self, record_id: str, context: Sequence[str] = ()) -> str | None:
        """
        Название и заметка дела; дело ищется в дне из кнопки, а без него — в сегодняшнем
        """
        day = unpack_day(context[0]) if context else self._today()
        plan = await self._planner.day(day, self._tz)
        items = plan.get("items") or []
        item = next((item for item in items if str(item.get("id_")) == record_id), None)
        return None if item is None else joined(item.get("title"), item.get("notes"))

    async def remove(self, record_id: str) -> bool:
        """
        Удалить дело
        """
        return await self._planner.delete_item(record_id)


class RoadmapDestination:
    """
    Пункт плана или баг сервиса или проекта, выбранного кнопкой
    """

    needs_place = True
    open_action: Action | None = None

    def __init__(
        self,
        roadmap: Roadmap,
        kind: str = "plan",
        label: str = "🧭 План развития",
        target: str = "в планы развития",
    ) -> None:
        """
        Запомнить командный центр и вид записи: пункт плана или баг
        """
        self._roadmap = roadmap
        self._kind = kind
        self.label = label
        self.target = target

    async def places(self, parent: str | None = None) -> Sequence[Place]:
        """
        Проекты и сервисы на выбор или части проекта parent
        """
        return await self._roadmap.places(parent)

    async def save(self, text: str, place_id: str | None = None) -> Saved:
        """
        Добавить пункт в план выбранного места; без сервиса или слишком длинный текст — отказ
        """
        if place_id is None:
            raise SectionUnavailableError(NO_ROADMAP_SECTIONS)
        if len(text) > ROADMAP_TEXT_LIMIT:
            raise SectionUnavailableError(ROADMAP_TEXT_TOO_LONG)
        saved = await self._roadmap.add(place_id, text, self._kind)
        return Saved(saved, Capture.parse(text).title)

    async def text_of(self, record_id: str, context: Sequence[str] = ()) -> str | None:
        """
        Текст пункта
        """
        return await self._roadmap.item_text(record_id)

    async def remove(self, record_id: str) -> bool:
        """
        Удалить пункт
        """
        return await self._roadmap.delete(record_id)


class MuseumDestination(BaseDestination):
    """
    Работа в личном музее: «Название, автор, где увидела, заметка»
    """

    label = "🖼 Музей"
    target = "в личный музей"
    open_action = Action.ARTWORK

    def __init__(self, museum: Museum) -> None:
        """
        Запомнить музей
        """
        self._museum = museum

    async def save(self, text: str, place_id: str | None = None) -> Saved:
        """
        Добавить работу без изображения
        """
        return await create_artwork(self._museum, text, ())

    async def text_of(self, record_id: str, context: Sequence[str] = ()) -> str | None:
        """
        Название, автор и место работы
        """
        work = await self._museum.work(record_id)
        if work is None:
            return None
        return ", ".join(str(work[key]) for key in ("title", "author", "seen_at") if work.get(key))

    async def remove(self, record_id: str) -> bool:
        """
        Удалить работу вместе с изображениями
        """
        return await self._museum.delete(record_id)


class PublicationDestination(BaseDestination):
    """
    Заготовка поста в публикациях: заголовок из первой строки, весь текст — текст поста
    """

    label = "✍️ Пост"
    target = "в публикации заготовкой поста"
    open_action = Action.POST

    def __init__(self, publications: Publications) -> None:
        """
        Запомнить публикации
        """
        self._publications = publications

    async def save(self, text: str, place_id: str | None = None) -> Saved:
        """
        Создать заготовку: пустая строка в тексте начинает абзац, #теги остаются в тексте
        """
        title = short(note_heading({"body": text}), POST_TITLE_LIMIT)
        return Saved(await self._publications.create(title, text_to_html(text)), title)

    async def text_of(self, record_id: str, context: Sequence[str] = ()) -> str | None:
        """
        Текст поста без разметки, а у пустой заготовки — её заголовок
        """
        publication = await self._publications.publication(record_id)
        if publication is None:
            return None
        return html_to_text(publication.get("text") or "") or publication.get("title") or ""

    async def remove(self, record_id: str) -> bool:
        """
        Удалить заготовку
        """
        return await self._publications.delete(record_id)


async def create_artwork(museum: Museum, text: str, images: Sequence[tuple[bytes, str]]) -> Saved:
    """
    Работа из текста с изображениями по порядку: первое станет обложкой

    Если изображение не легло, работа удаляется: повторная отправка создаст её заново
    и не оставит пустой копии.
    """
    fields = artwork_fields(text)
    work_id = await museum.create(fields)
    try:
        for content, content_type in images:
            await museum.add_image(work_id, content, content_type)
    except SectionUnavailableError:
        await museum.delete(work_id)
        raise
    return Saved(work_id, fields["title"])


def joined(title: object, details: object) -> str:
    """
    Текст записи из названия и подробностей, как его можно продиктовать заново
    """
    parts = [str(part).strip() for part in (title, details) if part and str(part).strip()]
    return ", ".join(parts)


# Виды позиций трекера и подписи их кнопок
TRACKER_KINDS: Final[Mapping[Destination, tuple[str, str]]] = {
    Destination.MOVIE: ("movie", "🎬 Фильм"),
    Destination.SERIES: ("series", "📺 Сериал"),
    Destination.ANIME: ("anime", "🍥 Аниме"),
    Destination.CARTOON: ("cartoon", "🧸 Мультфильм"),
    Destination.BOOK: ("book", "📚 Книга"),
    Destination.GAME: ("game", "🎮 Игра"),
}


@dataclass(frozen=True, slots=True)
class DestinationScope:
    """
    Что нужно разделам быстрой записи: подключённые разделы, сегодняшняя дата и пояс
    """

    sections: Sections
    today: Callable[[], date]
    tz: str


type DestinationFactory = Callable[[DestinationScope], Mapping[Destination, DestinationHandler]]

# Разделы быстрой записи в порядке кнопок; раздел подключается объявлением фабрики
DESTINATION_FACTORIES: Final[dict[SectionKey, DestinationFactory]] = {}


def destination_factory(
    key: SectionKey,
) -> Callable[[DestinationFactory], DestinationFactory]:
    """
    Зарегистрировать фабрику разделов быстрой записи для раздела приложения
    """

    def register(factory: DestinationFactory) -> DestinationFactory:
        """
        Запомнить фабрику под ключом раздела
        """
        DESTINATION_FACTORIES[key] = factory
        return factory

    return register


@destination_factory(SectionKey.TRACKER)
def tracker_destinations(scope: DestinationScope) -> Mapping[Destination, DestinationHandler]:
    """
    Позиции трекера каждого вида
    """
    tracker = require(scope.sections.tracker, SectionKey.TRACKER)
    return {
        key: TrackerDestination(tracker, kind, label)
        for key, (kind, label) in TRACKER_KINDS.items()
    }


@destination_factory(SectionKey.NOTES)
def note_destinations(scope: DestinationScope) -> Mapping[Destination, DestinationHandler]:
    """
    Идея и цель в заметках
    """
    notes = require(scope.sections.notes, SectionKey.NOTES)
    return {
        Destination.IDEA: NoteDestination(notes, "idea", "💡 Идея", "в заметки идеей"),
        Destination.GOAL: NoteDestination(notes, "goal", "🎯 Цель", "в заметки целью"),
    }


@destination_factory(SectionKey.WISHLIST)
def purchase_destinations(scope: DestinationScope) -> Mapping[Destination, DestinationHandler]:
    """
    Планируемая покупка
    """
    wishlist = require(scope.sections.wishlist, SectionKey.WISHLIST)
    return {Destination.PURCHASE: PurchaseDestination(wishlist)}


@destination_factory(SectionKey.DIARY)
def diary_destinations(scope: DestinationScope) -> Mapping[Destination, DestinationHandler]:
    """
    Запись дневника за сегодня
    """
    diary = require(scope.sections.diary, SectionKey.DIARY)
    return {Destination.DIARY: DiaryDestination(diary, scope.today)}


@destination_factory(SectionKey.PLANNER)
def day_plan_destinations(scope: DestinationScope) -> Mapping[Destination, DestinationHandler]:
    """
    Дело в плане дня
    """
    planner = require(scope.sections.planner, SectionKey.PLANNER)
    return {Destination.DAY: DayPlanDestination(planner, scope.today, scope.tz)}


@destination_factory(SectionKey.ROADMAP)
def roadmap_destinations(scope: DestinationScope) -> Mapping[Destination, DestinationHandler]:
    """
    Пункт плана и баг командного центра
    """
    roadmap = require(scope.sections.roadmap, SectionKey.ROADMAP)
    return {
        Destination.ROADMAP: RoadmapDestination(roadmap),
        Destination.BUG: RoadmapDestination(roadmap, "bug", "🐞 Баг", "в баги командного центра"),
    }


@destination_factory(SectionKey.MUSEUM)
def museum_destinations(scope: DestinationScope) -> Mapping[Destination, DestinationHandler]:
    """
    Работа личного музея
    """
    museum = require(scope.sections.museum, SectionKey.MUSEUM)
    return {Destination.ARTWORK: MuseumDestination(museum)}


@destination_factory(SectionKey.PUBLICATIONS)
def post_destinations(scope: DestinationScope) -> Mapping[Destination, DestinationHandler]:
    """
    Заготовка поста
    """
    publications = require(scope.sections.publications, SectionKey.PUBLICATIONS)
    return {Destination.POST: PublicationDestination(publications)}


def destinations(
    sections: Sections, today: Callable[[], date], tz: str
) -> dict[Destination, DestinationHandler]:
    """
    Реестр разделов для быстрой записи в порядке кнопок; ненастроенные разделы пропущены
    """
    scope = DestinationScope(sections, today, tz)
    return {
        destination: handler
        for key, factory in DESTINATION_FACTORIES.items()
        if sections.connected(key)
        for destination, handler in factory(scope).items()
    }
