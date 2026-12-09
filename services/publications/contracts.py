"""
Контракты хранения, нужные сценариям Publications
"""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Protocol
from uuid import UUID

from services.common.ai.base import AIProvider
from services.common.crud import CrudStore
from services.publications.enums import ParseMode, PublicationStatus, ReviewKind, ReviewMode
from services.publications.schema.publication import (
    CreatePublication,
    IllustrationSlot,
    PublicationFilter,
    ScheduleState,
    StoredReview,
    UpdateIllustration,
    UpdatePublication,
)


class IllustrationData(Protocol):
    """
    Метаданные иллюстрации независимо от способа хранения
    """

    id_: UUID
    publication_id: UUID
    content_type: str
    size: int
    position: int
    created_at: datetime


class PublicationData(Protocol):
    """
    Поля публикации независимо от способа хранения
    """

    id_: UUID
    title: str | None
    text: str
    parse_mode: ParseMode
    status: PublicationStatus
    channel_id: int | None
    publish_at: datetime | None
    text_message_id: int | None
    media_message_ids: Sequence[int]
    error: str | None
    illustrations: Sequence[IllustrationData]
    created_at: datetime
    updated_at: datetime


class ReviewData(Protocol):
    """
    Результат проверки независимо от способа хранения
    """

    id_: UUID
    publication_id: UUID
    provider: AIProvider
    kind: ReviewKind
    mode: ReviewMode
    source_text: str
    result: str
    created_at: datetime


class Publications(
    CrudStore[PublicationData, CreatePublication, UpdatePublication, PublicationFilter], Protocol
):
    """
    Операции хранения публикаций
    """

    async def locked(self, publication_id: UUID) -> PublicationData | None:
        """
        Читает и блокирует публикацию
        """
        ...

    async def locked_many(self, publication_ids: Sequence[UUID]) -> list[PublicationData]:
        """
        Читает и блокирует несколько публикаций
        """
        ...

    async def set_state(self, publication_id: UUID, state: ScheduleState) -> None:
        """
        Записывает состояние планирования
        """
        ...


class Illustrations(Protocol):
    """
    Операции хранения метаданных иллюстраций
    """

    async def create(self, record: IllustrationSlot) -> IllustrationData:
        """
        Сохраняет иллюстрацию
        """
        ...

    async def get(self, record_id: UUID) -> IllustrationData | None:
        """
        Читает иллюстрацию
        """
        ...

    async def update(self, record_id: UUID, record: UpdateIllustration) -> IllustrationData | None:
        """
        Меняет место иллюстрации
        """
        ...

    async def delete_many(self, record_ids: Sequence[UUID]) -> int:
        """
        Удаляет иллюстрации
        """
        ...

    async def next_position(self, publication_id: UUID) -> int:
        """
        Возвращает место для новой иллюстрации
        """
        ...

    async def count(self, publication_id: UUID) -> int:
        """
        Возвращает число иллюстраций публикации
        """
        ...

    async def ids_for(self, publication_ids: Sequence[UUID]) -> list[UUID]:
        """
        Возвращает иллюстрации публикаций
        """
        ...


class Reviews(Protocol):
    """
    Операции хранения результатов проверок
    """

    async def create(self, record: StoredReview) -> ReviewData:
        """
        Сохраняет результат проверки
        """
        ...

    async def for_publication(self, publication_id: UUID) -> list[ReviewData]:
        """
        Возвращает проверки публикации
        """
        ...


@dataclass(frozen=True, slots=True)
class PublicationStores:
    """
    Репозитории Publications одной транзакции
    """

    publications: Publications
    illustrations: Illustrations
    reviews: Reviews
