"""
Ответы разделов, которые читает бот: обязательные поля проверяются на границе клиента

Модели — словари с проверенными полями: экраны читают их как раньше, а поля, которых бот
не знает, сохраняются. Ответ без нужного поля становится ошибкой раздела, а не падением
обработки события.
"""

from typing import Any, Final, NotRequired, TypedDict

from pydantic import ConfigDict, TypeAdapter, with_config

# Поля, которых нет в модели, сохраняются: экраны читают и необязательные поля
KEEP_EXTRA: Final = ConfigDict(extra="allow")


@with_config(KEEP_EXTRA)
class PlanItem(TypedDict):
    """
    Дело плана дня
    """

    id_: str
    title: str


@with_config(KEEP_EXTRA)
class CalendarEvent(TypedDict):
    """
    Событие календаря в плане дня
    """

    title: str


@with_config(KEEP_EXTRA)
class DayCalendar(TypedDict, total=False):
    """
    События календаря дня или причина, по которой их нет
    """

    events: list[CalendarEvent] | None
    error: str | None


@with_config(KEEP_EXTRA)
class DayPlan(TypedDict, total=False):
    """
    Собранный план дня: дела и календарь
    """

    items: list[PlanItem] | None
    calendar: DayCalendar | None


@with_config(KEEP_EXTRA)
class TrackerQuote(TypedDict):
    """
    Цитата позиции трекера
    """

    text: str


@with_config(KEEP_EXTRA)
class TrackerFile(TypedDict):
    """
    Кадр или файл позиции трекера
    """

    id_: str


@with_config(KEEP_EXTRA)
class TrackerItem(TypedDict):
    """
    Позиция трекера с кадрами, файлами и цитатами
    """

    id_: str
    title: str
    quotes: NotRequired[list[TrackerQuote] | None]
    images: NotRequired[list[TrackerFile] | None]
    media: NotRequired[list[TrackerFile] | None]
    genres: NotRequired[list[str] | None]


@with_config(KEEP_EXTRA)
class NoteStep(TypedDict):
    """
    Шаг цели
    """

    done: bool
    text: str


@with_config(KEEP_EXTRA)
class Note(TypedDict):
    """
    Запись заметок: заметка, идея или цель
    """

    id_: str
    kind: str
    steps: NotRequired[list[NoteStep] | None]


@with_config(KEEP_EXTRA)
class Purchase(TypedDict):
    """
    Планируемая покупка
    """

    title: str


@with_config(KEEP_EXTRA)
class DiaryEntry(TypedDict, total=False):
    """
    Запись дневника: все поля читаются с запасным значением
    """

    values: dict[str, Any] | None


@with_config(KEEP_EXTRA)
class TemplateEntry(TypedDict):
    """
    Запись дневника по типу записи, которую бот дополняет
    """

    id_: str
    values: NotRequired[dict[str, Any]]


@with_config(KEEP_EXTRA)
class TemplateColumn(TypedDict):
    """
    Колонка поля-списка в типе записи дневника
    """

    id: str


@with_config(KEEP_EXTRA)
class TemplateField(TypedDict, total=False):
    """
    Поле типа записи дневника
    """

    id: str
    kind: str
    columns: list[TemplateColumn] | None


@with_config(KEEP_EXTRA)
class DiaryTemplate(TypedDict):
    """
    Тип записи дневника
    """

    id_: str
    fields: NotRequired[list[TemplateField]]


@with_config(KEEP_EXTRA)
class ArtworkImage(TypedDict):
    """
    Изображение работы музея
    """

    id_: str


@with_config(KEEP_EXTRA)
class Artwork(TypedDict):
    """
    Работа личного музея
    """

    id_: str
    title: str
    images: NotRequired[list[ArtworkImage] | None]


@with_config(KEEP_EXTRA)
class PickedArtwork(TypedDict, total=False):
    """
    Работа, выбранная музеем; без работы — None
    """

    work: Artwork | None


@with_config(KEEP_EXTRA)
class MoodboardFolder(TypedDict):
    """
    Папка мудбордов с числом картинок
    """

    id_: str
    title: str
    boards: int


@with_config(KEEP_EXTRA)
class MoodboardOverview(TypedDict):
    """
    Папки по порядку и число мудбордов без папки
    """

    unfiled: int
    folders: list[MoodboardFolder]


@with_config(KEEP_EXTRA)
class Moodboard(TypedDict):
    """
    Мудборд: картинка с названием
    """

    id_: str
    title: str
    notes: NotRequired[str | None]


@with_config(KEEP_EXTRA)
class MoodboardPage(TypedDict):
    """
    Страница мудбордов и курсор следующей
    """

    items: list[Moodboard]
    next_cursor: NotRequired[str | None]


@with_config(KEEP_EXTRA)
class AddedBoard(TypedDict):
    """
    Ответ на добавление мудборда
    """

    id: str
    duplicate: NotRequired[bool]


@with_config(KEEP_EXTRA)
class Titled(TypedDict):
    """
    Запись, которую бот показывает кнопкой: зал музея или рецепт
    """

    id_: str
    title: str


@with_config(KEEP_EXTRA)
class SkinStep(TypedDict):
    """
    Шаг ухода за кожей
    """

    title: str


@with_config(KEEP_EXTRA)
class SkinSlot(TypedDict):
    """
    Уход утром или вечером
    """

    period: str
    steps: NotRequired[list[SkinStep] | None]


@with_config(KEEP_EXTRA)
class Dose(TypedDict):
    """
    Приём лекарства по расписанию
    """

    medicine_id: str
    title: str
    time: str


@with_config(KEEP_EXTRA)
class CareDay(TypedDict, total=False):
    """
    День ухода: уход за кожей и приёмы лекарств
    """

    skin: list[SkinSlot] | None
    doses: list[Dose] | None


@with_config(KEEP_EXTRA)
class Ingredient(TypedDict):
    """
    Продукт рецепта
    """

    name: str


@with_config(KEEP_EXTRA)
class Recipe(TypedDict):
    """
    Рецепт с продуктами и шагами
    """

    id_: str
    title: str
    ingredients: NotRequired[list[Ingredient] | None]
    steps: NotRequired[list[str] | None]


@with_config(KEEP_EXTRA)
class PrescriptionImage(TypedDict):
    """
    Фотография назначения врача
    """

    id_: str


@with_config(KEEP_EXTRA)
class Prescription(TypedDict):
    """
    Назначение врача с фотографиями по порядку
    """

    id_: str
    title: str
    issued_on: str
    doctor: NotRequired[str | None]
    instructions: NotRequired[str | None]
    images: NotRequired[list[PrescriptionImage] | None]


@with_config(KEEP_EXTRA)
class Publication(TypedDict):
    """
    Заготовка или публикация в работе
    """

    id_: str


@with_config(KEEP_EXTRA)
class RoadmapArea(TypedDict):
    """
    Сервис, в план которого добавляются пункты
    """

    area: str
    title: str


@with_config(KEEP_EXTRA)
class RoadmapTask(TypedDict):
    """
    Пункт плана или баг
    """

    id_: str
    text: str


@with_config(KEEP_EXTRA)
class RoadmapBoard(TypedDict):
    """
    Сервисы «Осьминога»
    """

    areas: list[RoadmapArea]


@with_config(KEEP_EXTRA)
class RoadmapProject(TypedDict):
    """
    Проект и его части; первая часть — «Общее»
    """

    id_: str
    name: str
    areas: list[RoadmapArea]


@with_config(KEEP_EXTRA)
class RoadmapProjects(TypedDict):
    """
    Проекты в порядке создания
    """

    projects: list[RoadmapProject]


@with_config(KEEP_EXTRA)
class Created(TypedDict):
    """
    Ответ на создание записи
    """

    id: str


@with_config(KEEP_EXTRA)
class Deleted(TypedDict, total=False):
    """
    Ответ на удаление записей
    """

    deleted: int | None


DAY_PLAN: Final = TypeAdapter(DayPlan)
TRACKER_ITEM: Final = TypeAdapter(TrackerItem)
TRACKER_ITEMS: Final = TypeAdapter(list[TrackerItem])
NOTE: Final = TypeAdapter(Note)
NOTES: Final = TypeAdapter(list[Note])
PURCHASE: Final = TypeAdapter(Purchase)
PURCHASES: Final = TypeAdapter(list[Purchase])
DIARY_ENTRY: Final = TypeAdapter(DiaryEntry)
DIARY_ENTRIES: Final = TypeAdapter(list[DiaryEntry])
TEMPLATE_ENTRIES: Final = TypeAdapter(list[TemplateEntry])
DIARY_TEMPLATES: Final = TypeAdapter(list[DiaryTemplate])
ARTWORK: Final = TypeAdapter(Artwork)
PICKED_ARTWORK: Final = TypeAdapter(PickedArtwork)
MOODBOARD_OVERVIEW: Final = TypeAdapter(MoodboardOverview)
MOODBOARD_PAGE: Final = TypeAdapter(MoodboardPage)
ADDED_MOODBOARD: Final = TypeAdapter(AddedBoard)
TITLED_LIST: Final = TypeAdapter(list[Titled])
CARE_DAY: Final = TypeAdapter(CareDay)
RECIPE: Final = TypeAdapter(Recipe)
PRESCRIPTION: Final = TypeAdapter(Prescription)
PRESCRIPTIONS: Final = TypeAdapter(list[Prescription])
PUBLICATION: Final = TypeAdapter(Publication)
PUBLICATIONS: Final = TypeAdapter(list[Publication])
ROADMAP_BOARD: Final = TypeAdapter(RoadmapBoard)
ROADMAP_PROJECTS: Final = TypeAdapter(RoadmapProjects)
ROADMAP_TASK: Final = TypeAdapter(RoadmapTask)
CREATED: Final = TypeAdapter(Created)
DELETED: Final = TypeAdapter(Deleted)
