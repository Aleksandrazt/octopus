"""
Контракты API трекера
"""

from datetime import date, datetime
from typing import Annotated, Final, Self, cast
from uuid import UUID

from pydantic import (
    MISSING,
    AfterValidator,
    AnyHttpUrl,
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    TypeAdapter,
    computed_field,
    model_validator,
)

from services.common.schemas.schema import BaseObject, FilteredQuery, SortedPagination
from services.common.schemas.sorting import SortField
from services.tracker.enums import TitleKind, TrackStatus
from services.tracker.listening import bookmark
from services.tracker.schema.media import ReadMedia

HTTP_URL = TypeAdapter(AnyHttpUrl)
MAX_GENRES: Final = 20
MIN_YEAR: Final = 1800
MAX_YEAR: Final = 2200
MIN_RATING: Final = 1
MAX_RATING: Final = 10
# Порог байесовского среднего: столько работ со средней оценкой раздела добавляется
# каждому автору, чтобы одна работа на 10 не обходила двадцать работ в среднем на 9
DEFAULT_TOP_THRESHOLD: Final = 3
DEFAULT_TOP_LIMIT: Final = 20
MAX_TOP_LIMIT: Final = 100
# Столько позиций помещается в одну страницу списка
MAX_IDS_PER_LIST: Final = 100

Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
QuoteText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=5000)]
NoteText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=10000)]
QuoteSource = Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)]
Creator = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Platform = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
Person = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
Genre = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=50)]
Caption = Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)]
Search = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
HttpLink = Annotated[str, AfterValidator(lambda value: str(HTTP_URL.validate_python(value)))]
Rating = Annotated[int, Field(ge=MIN_RATING, le=MAX_RATING)]
Year = Annotated[int, Field(ge=MIN_YEAR, le=MAX_YEAR)]
Count = Annotated[int, Field(ge=0)]


def unique_genres(genres: list[str]) -> list[str]:
    """
    Убрать повторы жанров без учёта регистра, сохранив порядок и написание первого
    """
    seen: dict[str, str] = {}
    for genre in genres:
        seen.setdefault(genre.casefold(), genre)
    return list(seen.values())


Genres = Annotated[list[Genre], Field(max_length=MAX_GENRES), AfterValidator(unique_genres)]


def image_content_url(image_id: UUID) -> str:
    """
    Путь загрузки файла изображения
    """
    return f"/tracker/images/{image_id}/content"


class ItemFields(BaseModel):
    """
    Необязательные поля позиции, общие для создания и изменения
    """

    rating: Rating | None = None
    creator: Creator | None = None
    year: Year | None = None
    platform: Platform | None = None
    season: Count | None = None
    progress: Count | None = None
    progress_total: Count | None = None
    comment: str | None = None
    url: HttpLink | None = None
    recommended_by: Person | None = None
    started_at: date | None = None
    finished_at: date | None = None


class CreateItem(ItemFields):
    """
    Контракт создания позиции
    """

    kind: TitleKind
    title: Title
    status: TrackStatus = TrackStatus.PLANNED
    genres: Genres = Field(default_factory=list)


class UpdateItem(ItemFields):
    """
    Контракт изменения позиции; пропущенные поля сохраняют значения
    """

    # MISSING означает пропуск поля PATCH и исключается из JSON и схемы ответа
    kind: TitleKind | MISSING = MISSING
    title: Title | MISSING = MISSING
    status: TrackStatus | MISSING = MISSING
    genres: Genres | MISSING = MISSING


class ImportedItem(CreateItem):
    """
    Позиция из внешнего источника с ключом, по которому повторный импорт её узнаёт
    """

    import_key: str


class ItemFilter(BaseModel):
    """
    Фильтры списка позиций
    """

    ids: Annotated[list[UUID], Field(max_length=MAX_IDS_PER_LIST)] | None = None
    kind: list[TitleKind] | None = None
    status: list[TrackStatus] | None = None
    genre: Genre | None = None
    creator: Creator | None = None
    search: Search | None = None


class ItemSortField(SortField):
    """
    Поля сортировки позиций и типы их значений в курсоре
    """

    TITLE = "title", str
    CREATED_AT = "created_at", cast(type, AwareDatetime)
    UPDATED_AT = "updated_at", cast(type, AwareDatetime)
    RATING = "rating", int, "rating_rank"
    CREATOR = "creator", str, "creator_rank"
    FINISHED_AT = "finished_at", date, "finished_rank"


class ItemListQuery(ItemFilter, SortedPagination[ItemSortField], FilteredQuery[ItemFilter]):
    """
    Параметры списка позиций
    """


class ReadImage(BaseObject):
    """
    Метаданные изображения и адрес его содержимого
    """

    model_config = ConfigDict(from_attributes=True)

    content_type: str
    size: int
    caption: str | None
    position: int
    created_at: datetime

    @computed_field
    @property
    def content_url(self) -> str:
        """
        Путь загрузки файла изображения
        """
        return image_content_url(self.id_)


class ReadQuote(BaseObject):
    """
    Цитата позиции
    """

    model_config = ConfigDict(from_attributes=True)

    text: str
    source: str | None
    diary_entry_id: UUID | None
    position: int
    created_at: datetime


class ReadNote(BaseObject):
    """
    Заметка к позиции
    """

    model_config = ConfigDict(from_attributes=True)

    text: str
    created_at: datetime


class PassFields(BaseModel):
    """
    Поля позиции, которые меняются от раза к разу и сохраняются в истории при повторе

    Название, автор, жанры, кадры, файлы и цитаты общие для всех разов и остаются у позиции.
    """

    status: TrackStatus
    rating: int | None
    comment: str | None
    started_at: date | None
    finished_at: date | None
    season: int | None
    progress: int | None
    progress_total: int | None
    platform: str | None
    url: str | None
    recommended_by: str | None
    diary_entry_id: UUID | None
    publication_id: UUID | None


class ReadPass(PassFields, BaseObject):
    """
    Прошлое прохождение позиции со всеми полями и ссылками того раза
    """

    model_config = ConfigDict(from_attributes=True)

    created_at: datetime


class PassSlot(PassFields):
    """
    Прохождение, снятое с позиции перед повтором, для сохранения в базе
    """

    item_id: UUID


class UpdatePass(BaseModel):
    """
    Изменение мыслей прошлого прохождения
    """

    comment: str | None


class ReadItem(BaseObject):
    """
    Позиция трекера с кадрами, файлами, цитатами и прошлыми прохождениями
    """

    model_config = ConfigDict(from_attributes=True)

    kind: TitleKind
    title: str
    status: TrackStatus
    rating: int | None
    creator: str | None
    year: int | None
    genres: list[str]
    platform: str | None
    season: int | None
    progress: int | None
    progress_total: int | None
    comment: str | None
    url: str | None
    recommended_by: str | None
    started_at: date | None
    finished_at: date | None
    diary_entry_id: UUID | None
    publication_id: UUID | None
    images: list[ReadImage]
    media: list[ReadMedia]
    quotes: list[ReadQuote]
    notes: list[ReadNote]
    passes: list[ReadPass]
    created_at: datetime
    updated_at: datetime
    import_key: str | None = Field(default=None, exclude=True)

    @computed_field
    @property
    def imported(self) -> bool:
        """
        Позиция пришла из импорта: это прошлое, в дневник её не предлагают
        """
        return self.import_key is not None

    @computed_field
    @property
    def last_listened_id(self) -> UUID | None:
        """
        Последний прослушанный файл аудиокниги
        """
        last, _ = bookmark(self.kind, self.media, self.season, self.progress)
        return last.id_ if last else None

    @computed_field
    @property
    def next_listen_id(self) -> UUID | None:
        """
        Файл, с которого слушать аудиокнигу дальше
        """
        _, following = bookmark(self.kind, self.media, self.season, self.progress)
        return following.id_ if following else None


class ItemPage(BaseModel):
    """
    Страница позиций и курсор следующей страницы
    """

    items: list[ReadItem]
    next_cursor: str | None


class ImageSlot(BaseModel):
    """
    Метаданные нового изображения для сохранения в базе
    """

    id_: UUID
    item_id: UUID
    content_type: str
    size: int
    caption: str | None
    position: int
    sha256: str | None = None


class UpdateImage(BaseModel):
    """
    Изменение подписи и места изображения
    """

    caption: Caption | None = None
    position: Annotated[int, Field(ge=0)] | MISSING = MISSING


class CreateQuote(BaseModel):
    """
    Новая цитата позиции
    """

    text: QuoteText
    source: QuoteSource | None = None


class UpdateQuote(BaseModel):
    """
    Изменение текста, источника или места цитаты
    """

    text: QuoteText | MISSING = MISSING
    source: QuoteSource | None | MISSING = MISSING
    position: Annotated[int, Field(ge=0)] | MISSING = MISSING


class QuoteSlot(CreateQuote):
    """
    Цитата с позицией и местом в списке для сохранения в базе
    """

    item_id: UUID
    position: int


class NoteBody(BaseModel):
    """
    Текст заметки: новый или исправленный
    """

    text: NoteText


class NoteSlot(NoteBody):
    """
    Заметка с позицией для сохранения в базе
    """

    item_id: UUID


class ImportResult(BaseModel):
    """
    Итог импорта: сколько позиций добавлено и сколько уже было
    """

    created: int
    skipped: int


class ForgottenDiaryEntries(BaseModel):
    """
    Сколько позиций и цитат потеряли ссылку на удалённую в дневнике запись
    """

    cleared: int


class SyncedPublications(BaseModel):
    """
    Сколько позиций потеряли ссылку на удалённую заготовку и у скольких постов исправлен вид
    """

    cleared: int
    retyped: int


class TrackerFeatures(BaseModel):
    """
    Возможности трекера, зависящие от сборки: подключены ли дневник и публикации
    """

    diary: bool
    publications: bool


class CreatorsQuery(BaseModel):
    """
    Параметры списка авторов для подсказок: виды позиций
    """

    kind: list[TitleKind] | None = None


class TopCreatorsQuery(BaseModel):
    """
    Параметры топа авторов: виды позиций, порог байесовского среднего и размер топа
    """

    kind: list[TitleKind] | None = None
    threshold: Annotated[int, Field(ge=0, le=50)] = DEFAULT_TOP_THRESHOLD
    limit: Annotated[int, Field(ge=1, le=MAX_TOP_LIMIT)] = DEFAULT_TOP_LIMIT


class TopCreator(BaseModel):
    """
    Автор в топе: средняя оценка, число работ и взвешенная оценка для порядка
    """

    model_config = ConfigDict(from_attributes=True)

    creator: str
    count: int
    average: float
    score: float

    @model_validator(mode="after")
    def rounded(self) -> Self:
        """
        Округлить оценки до сотых для показа
        """
        self.average = round(self.average, 2)
        self.score = round(self.score, 2)
        return self
