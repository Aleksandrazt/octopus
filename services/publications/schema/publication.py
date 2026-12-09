"""
Контракты API публикаций
"""

from datetime import datetime
from typing import Annotated, Literal, cast
from uuid import UUID

from pydantic import (
    MISSING,
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    computed_field,
)

from services.common.ai.base import AIProvider
from services.common.schemas.schema import BaseObject, SortedPagination
from services.common.schemas.sorting import SortField
from services.publications.enums import ParseMode, PublicationStatus, ReviewKind, ReviewMode

# Ограничение Telegram на длину текста одного сообщения
TELEGRAM_TEXT_LIMIT = 4096

Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
PublicationText = Annotated[str, StringConstraints(min_length=1, max_length=TELEGRAM_TEXT_LIMIT)]


class CreatePublication(BaseModel):
    """
    Создание черновика публикации
    """

    text: PublicationText
    title: Title | None = None
    parse_mode: ParseMode = ParseMode.HTML


class UpdatePublication(BaseModel):
    """
    Изменение черновика; пропущенные поля сохраняют значения
    """

    # MISSING означает пропуск поля PATCH и исключается из JSON и схемы ответа
    text: PublicationText | MISSING = MISSING
    title: Title | None = None
    parse_mode: ParseMode | MISSING = MISSING


class UpdateIllustration(BaseModel):
    """
    Изменение места иллюстрации в альбоме
    """

    position: Annotated[int, Field(ge=0)]


class PublicationFilter(BaseModel):
    """
    Отбор публикаций по состоянию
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
    position: int
    created_at: datetime

    @computed_field
    @property
    def content_url(self) -> str:
        """
        Путь загрузки файла иллюстрации
        """
        return f"/publications/illustrations/{self.id_}/content"


class ReadPublication(BaseObject):
    """
    Публикация с иллюстрациями и состоянием планирования
    """

    model_config = ConfigDict(from_attributes=True)

    title: str | None
    text: str
    parse_mode: ParseMode
    status: PublicationStatus
    channel_id: int | None
    publish_at: datetime | None
    text_message_id: int | None
    media_message_ids: list[int]
    error: str | None
    illustrations: list[ReadIllustration]
    created_at: datetime
    updated_at: datetime


class PublicationPage(BaseModel):
    """
    Страница публикаций и курсор следующей страницы
    """

    items: list[ReadPublication]
    next_cursor: str | None


class RequestReview(BaseModel):
    """
    Запрос AI-проверки текущего текста публикации
    """

    provider: Literal[AIProvider.OPENAI, AIProvider.DEEPSEEK]
    kind: ReviewKind
    mode: ReviewMode = ReviewMode.RECOMMENDATIONS


class ReadReview(BaseObject):
    """
    Результат AI-проверки
    """

    model_config = ConfigDict(from_attributes=True)

    publication_id: UUID
    provider: AIProvider
    kind: ReviewKind
    mode: ReviewMode
    source_text: str
    result: str
    created_at: datetime


class ReviewList(BaseModel):
    """
    Проверки публикации от новых к старым
    """

    items: list[ReadReview]


class SchedulePublication(BaseModel):
    """
    Канал и время отложенной публикации
    """

    channel_id: int
    publish_at: AwareDatetime


class ReadChannel(BaseModel):
    """
    Канал, в который аккаунт может публиковать
    """

    id: int
    title: str
    username: str | None


class ChannelList(BaseModel):
    """
    Доступные каналы
    """

    items: list[ReadChannel]


class IllustrationSlot(BaseModel):
    """
    Метаданные новой иллюстрации для сохранения в базе
    """

    id_: UUID
    publication_id: UUID
    content_type: str
    size: int
    position: int


class StoredReview(BaseModel):
    """
    Результат проверки для сохранения в базе
    """

    publication_id: UUID
    provider: AIProvider
    kind: ReviewKind
    mode: ReviewMode
    source_text: str
    result: str


class ScheduleState(BaseModel):
    """
    Изменение состояния планирования; содержит только переданные поля
    """

    status: PublicationStatus | MISSING = MISSING
    channel_id: int | None = None
    publish_at: datetime | None = None
    text_message_id: int | None = None
    media_message_ids: list[int] | MISSING = MISSING
    error: str | None = None
