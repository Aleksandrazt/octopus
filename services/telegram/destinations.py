"""
Разделы, куда бот кладёт быструю запись: трекер, заметки, покупки, дневник, план дня, планы,
личный музей, заготовки постов и назначения врача
"""

from abc import abstractmethod
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from typing import Any, Final, override

from services.common.post_html import html_to_text, text_to_html
from services.telegram.callbacks import Action, pack_day, unpack_day
from services.telegram.capture import Capture, Destination
from services.telegram.care_views import PRESCRIPTION_FORMAT, prescription_fields
from services.telegram.contracts import (
    Care,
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
from services.telegram.museum_views import TITLE_PROMPT, artwork_fields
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


class PhotoDestination(BaseDestination):
    """
    Раздел, где запись — это текст с фотографиями; альбом ложится в одну запись

    Наследник задаёт подписи, поля записи из текста и запросы к своему разделу.
    """

    # Кнопка для фото, присланного без цели: подпись и действие
    photo_button: str
    photo_action: Action
    # Что прислать после «➕», просьба назвать запись и отказы
    media_prompt: str
    title_prompt: str
    no_video: str
    gone: str

    @abstractmethod
    def fields(self, text: str) -> dict[str, Any]:
        """
        Поля новой записи из текста; название лежит в title
        """

    @abstractmethod
    async def create(self, fields: Mapping[str, Any]) -> str:
        """
        Создать запись и вернуть её id
        """

    @abstractmethod
    async def add_photo(self, record_id: str, content: bytes, content_type: str) -> bool:
        """
        Добавить фото в конец записи; False, если записи нет
        """

    @abstractmethod
    async def remove(self, record_id: str) -> bool:
        """
        Удалить запись вместе с фото
        """

    async def save(self, text: str, place_id: str | None = None) -> Saved:
        """
        Создать запись без фото
        """
        return await self.save_photos(text, ())

    async def save_photos(self, text: str, photos: Sequence[tuple[bytes, str]]) -> Saved:
        """
        Создать запись из текста с фото по порядку

        Если фото не легло, запись удаляется: повторная отправка создаст её заново
        и не оставит пустой копии.
        """
        fields = self.fields(text)
        record_id = await self.create(fields)
        try:
            for content, content_type in photos:
                await self.add_photo(record_id, content, content_type)
        except SectionUnavailableError:
            await self.remove(record_id)
            raise
        return Saved(record_id, fields["title"])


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


class MuseumDestination(PhotoDestination):
    """
    Работа в личном музее: «Название, автор, где увидела, заметка»
    """

    label = "🖼 Музей"
    target = "в личный музей"
    open_action = Action.ARTWORK
    photo_button = "🖼 В музей"
    photo_action = Action.PHOTO_MUSEUM
    media_prompt = (
        "фото или альбом с подписью «Название, автор, где увидела, заметка» или только текст"
    )
    title_prompt = TITLE_PROMPT
    no_video = "В музей кладутся только фото: пришли фото работы или нажми «✖️ Отмена»"
    gone = "Работы больше нет в музее: пришли фото ещё раз"

    def __init__(self, museum: Museum) -> None:
        """
        Запомнить музей
        """
        self._museum = museum

    @override
    def fields(self, text: str) -> dict[str, Any]:
        """
        Название, автор, место, заметка и теги
        """
        return artwork_fields(text)

    @override
    async def create(self, fields: Mapping[str, Any]) -> str:
        """
        Добавить работу
        """
        return await self._museum.create(fields)

    @override
    async def add_photo(self, record_id: str, content: bytes, content_type: str) -> bool:
        """
        Добавить изображение; первое становится обложкой
        """
        return await self._museum.add_image(record_id, content, content_type)

    async def text_of(self, record_id: str, context: Sequence[str] = ()) -> str | None:
        """
        Название, автор и место работы
        """
        work = await self._museum.work(record_id)
        if work is None:
            return None
        return ", ".join(str(work[key]) for key in ("title", "author", "seen_at") if work.get(key))

    @override
    async def remove(self, record_id: str) -> bool:
        """
        Удалить работу вместе с изображениями
        """
        return await self._museum.delete(record_id)


class PrescriptionDestination(PhotoDestination):
    """
    Назначение врача за сегодня: «Ангина, как лечиться» и фото бумажки
    """

    label = "🩺 Назначение"
    target = "в назначения врача"
    open_action = Action.PRESCRIPTION
    photo_button = "🩺 В назначения врача"
    photo_action = Action.PHOTO_PRESCRIPTION
    media_prompt = f"фото или альбом с подписью {PRESCRIPTION_FORMAT} или только текст"
    title_prompt = f"Что лечим? Напиши {PRESCRIPTION_FORMAT}."
    no_video = "В назначения кладутся только фото: пришли фото бумажки или нажми «✖️ Отмена»"
    gone = "Назначения больше нет: пришли фото ещё раз"

    def __init__(self, care: Care, today: Callable[[], date]) -> None:
        """
        Запомнить раздел и источник сегодняшней даты
        """
        self._care = care
        self._today = today

    @override
    def fields(self, text: str) -> dict[str, Any]:
        """
        Повод, сегодняшняя дата приёма и как лечиться
        """
        return prescription_fields(text, self._today())

    @override
    async def create(self, fields: Mapping[str, Any]) -> str:
        """
        Добавить назначение
        """
        return await self._care.add_prescription(fields)

    @override
    async def add_photo(self, record_id: str, content: bytes, content_type: str) -> bool:
        """
        Добавить фото бумажки
        """
        return await self._care.add_prescription_image(record_id, content, content_type)

    async def text_of(self, record_id: str, context: Sequence[str] = ()) -> str | None:
        """
        Повод и как лечиться
        """
        prescription = await self._care.prescription(record_id)
        if prescription is None:
            return None
        return joined(prescription["title"], prescription.get("instructions"))

    @override
    async def remove(self, record_id: str) -> bool:
        """
        Удалить назначение вместе с фото
        """
        return await self._care.delete_prescription(record_id)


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
    Destination.AUDIOBOOK: ("audiobook", "🎧 Аудиокнига"),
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


@destination_factory(SectionKey.CARE)
def care_destinations(scope: DestinationScope) -> Mapping[Destination, DestinationHandler]:
    """
    Назначение врача
    """
    care = require(scope.sections.care, SectionKey.CARE)
    return {Destination.PRESCRIPTION: PrescriptionDestination(care, scope.today)}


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
