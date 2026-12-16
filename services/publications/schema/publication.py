"""
Контракты API публикаций
"""

from datetime import date, datetime
from typing import Annotated, Literal, cast
from uuid import UUID

from pydantic import (
    MISSING,
    AnyHttpUrl,
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    PlainSerializer,
    StringConstraints,
    computed_field,
)

from services.common.ai.base import AIProvider
from services.common.schemas.schema import BaseObject, SortedPagination
from services.common.schemas.sorting import SortField
from services.publications.enums import PublicationStatus, ReviewKind, VersionSource

# Предел размера HTML поста: с запасом для длинного текста с разметкой
TEXT_LIMIT = 200_000
QUOTE_LIMIT = 5000
PLAN_POINTS_LIMIT = 200
PLAN_POINT_LIMIT = 1000

Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
PublicationText = Annotated[str, StringConstraints(max_length=TEXT_LIMIT)]
SourceKey = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
Caption = Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)]
QuoteText = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=QUOTE_LIMIT)
]
QuoteSource = Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)]
# Ссылка проверяется как http(s)-адрес и хранится строкой
PostUrl = Annotated[AnyHttpUrl, Field(max_length=2048), PlainSerializer(str, return_type=str)]
PlanText = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=PLAN_POINT_LIMIT)
]
ReviewProvider = Literal[AIProvider.OPENAI, AIProvider.DEEPSEEK]
# Стадии, которые выбираются вручную; «выложено» ставится только публикацией
EditableStatus = Literal[PublicationStatus.DRAFT, PublicationStatus.IN_PROGRESS]


class PlanPoint(BaseModel):
    """
    Пункт плана поста: о чём сказать и упомянуто ли это уже в тексте
    """

    model_config = ConfigDict(from_attributes=True)

    text: PlanText
    done: bool = False


# План хранится отдельно от текста: в него подглядывают, пока пишут, и отмечают сказанное
Plan = Annotated[list[PlanPoint], Field(max_length=PLAN_POINTS_LIMIT)]


class CreatePublication(BaseModel):
    """
    Создание заготовки; source_key делает создание из другого сервиса идемпотентным
    """

    title: Title | None = None
    text: PublicationText = ""
    plan: Plan = []
    source_key: SourceKey | None = None


class UpdatePublication(BaseModel):
    """
    Изменение публикации; пропущенные поля сохраняют значения
    """

    # MISSING означает пропуск поля PATCH и исключается из JSON и схемы ответа
    title: Title | None | MISSING = MISSING
    text: PublicationText | MISSING = MISSING
    plan: Plan | MISSING = MISSING
    status: EditableStatus | MISSING = MISSING
    post_url: PostUrl | None | MISSING = MISSING


class PublishPublication(BaseModel):
    """
    Отметка «выложено» со ссылкой на пост и датой публикации
    """

    post_url: PostUrl | None = None
    published_on: date | None = None


class PublishedState(BaseModel):
    """
    Поля публикации, которые меняет отметка «выложено»
    """

    status: PublicationStatus
    post_url: str | None
    published_at: datetime


class DiaryLink(BaseModel):
    """
    Запись дневника публикации или её отсутствие
    """

    diary_entry_id: UUID | None


class TextChange(BaseModel):
    """
    Замена текста публикации
    """

    text: str


class UpdateIllustration(BaseModel):
    """
    Изменение места или подписи иллюстрации
    """

    position: Annotated[int, Field(ge=0)] | MISSING = MISSING
    caption: Caption | None | MISSING = MISSING


class CreateQuote(BaseModel):
    """
    Новая цитата публикации
    """

    text: QuoteText
    source: QuoteSource | None = None
    source_key: SourceKey | None = None


class UpdateQuote(BaseModel):
    """
    Изменение цитаты; пропущенные поля сохраняют значения
    """

    text: QuoteText | MISSING = MISSING
    source: QuoteSource | None | MISSING = MISSING
    position: Annotated[int, Field(ge=0)] | MISSING = MISSING


class PublicationFilter(BaseModel):
    """
    Отбор публикаций по стадии
    """

    status: list[PublicationStatus] | None = None


class PublicationSortField(SortField):
    """
    Поля сортировки публикаций
    """

    CREATED_AT = "created_at", cast(type, AwareDatetime)
    UPDATED_AT = "updated_at", cast(type, AwareDatetime)


class PublicationListQuery(PublicationFilter, SortedPagination[PublicationSortField]):
    """
    Параметры списка публикаций
    """

    def filters(self) -> PublicationFilter:
        """
        Выделить фильтры из параметров списка
        """
        return PublicationFilter(status=self.status)


class ReadIllustration(BaseObject):
    """
    Метаданные иллюстрации и адрес её содержимого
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
        Путь загрузки файла иллюстрации
        """
        return f"/publications/illustrations/{self.id_}/content"


class ReadQuote(BaseObject):
    """
    Цитата публикации
    """

    model_config = ConfigDict(from_attributes=True)

    text: str
    source: str | None
    position: int
    created_at: datetime


class ReadPublication(BaseObject):
    """
    Публикация с иллюстрациями и цитатами
    """

    model_config = ConfigDict(from_attributes=True)

    title: str | None
    text: str
    plan: list[PlanPoint]
    status: PublicationStatus
    post_url: str | None
    published_at: datetime | None
    diary_entry_id: UUID | None
    source_key: str | None
    illustrations: list[ReadIllustration]
    quotes: list[ReadQuote]
    created_at: datetime
    updated_at: datetime


class PublicationPage(BaseModel):
    """
    Страница публикаций и курсор следующей страницы
    """

    items: list[ReadPublication]
    next_cursor: str | None


class PublishResult(BaseModel):
    """
    Итог отметки «выложено»: запись дневника или причина, по которой её нет
    """

    diary_entry_id: UUID | None
    diary_error: str | None


class PublicationFeatures(BaseModel):
    """
    Подключённые к публикациям сервисы
    """

    diary: bool


class ForgottenDiaryEntries(BaseModel):
    """
    Сколько публикаций потеряли ссылку на удалённую запись дневника
    """

    cleared: int


class RequestReview(BaseModel):
    """
    Запрос AI-проверки текущего текста публикации
    """

    provider: ReviewProvider
    kind: ReviewKind


class ReadReview(BaseObject):
    """
    Результат AI-проверки
    """

    model_config = ConfigDict(from_attributes=True)

    publication_id: UUID
    provider: AIProvider
    kind: ReviewKind
    source_text: str
    result: str
    notes: str | None
    created_at: datetime


class ReviewList(BaseModel):
    """
    Проверки публикации от новых к старым
    """

    items: list[ReadReview]


class ReadProvider(BaseModel):
    """
    AI-провайдер проверки и наличие ключа для него
    """

    provider: AIProvider
    name: str
    configured: bool


class ProviderList(BaseModel):
    """
    Провайдеры, которым можно отправить текст
    """

    items: list[ReadProvider]


class ReadVersion(BaseObject):
    """
    Сохранённая версия текста
    """

    model_config = ConfigDict(from_attributes=True)

    publication_id: UUID
    text: str
    source: VersionSource
    provider: AIProvider | None
    created_at: datetime


class VersionList(BaseModel):
    """
    Версии текста от новых к старым
    """

    items: list[ReadVersion]


class IllustrationSlot(BaseModel):
    """
    Метаданные новой иллюстрации для сохранения в базе
    """

    id_: UUID
    publication_id: UUID
    content_type: str
    size: int
    position: int
    caption: str | None = None
    source_key: str | None = None


class QuoteSlot(CreateQuote):
    """
    Цитата с местом в списке для сохранения в базе
    """

    publication_id: UUID
    position: int


class StoredVersion(BaseModel):
    """
    Версия текста для сохранения в базе
    """

    publication_id: UUID
    text: str
    source: VersionSource
    provider: AIProvider | None = None


class StoredReview(BaseModel):
    """
    Результат проверки для сохранения в базе
    """

    publication_id: UUID
    provider: AIProvider
    kind: ReviewKind
    source_text: str
    result: str
    notes: str | None = None
