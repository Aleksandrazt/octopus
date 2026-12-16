"""
Контракты хранения, нужные сценариям Tracker
"""

from collections.abc import Collection, Sequence
from datetime import date, datetime
from typing import Protocol
from uuid import UUID

from services.common.crud import CrudStore
from services.tracker.enums import TitleKind, TrackStatus
from services.tracker.schema.item import (
    CreateItem,
    CreatorStats,
    ImageSlot,
    ImportedItem,
    ItemFilter,
    QuoteSlot,
    UpdateImage,
    UpdateItem,
    UpdateQuote,
)


class ImageData(Protocol):
    """
    Метаданные изображения независимо от способа хранения
    """

    id_: UUID
    item_id: UUID
    content_type: str
    size: int
    caption: str | None
    position: int
    created_at: datetime


class QuoteData(Protocol):
    """
    Цитата позиции независимо от способа хранения
    """

    id_: UUID
    item_id: UUID
    text: str
    source: str | None
    diary_entry_id: UUID | None
    position: int
    created_at: datetime


class ItemData(Protocol):
    """
    Поля позиции независимо от способа хранения
    """

    id_: UUID
    kind: TitleKind
    title: str
    status: TrackStatus
    rating: int | None
    creator: str | None
    year: int | None
    genres: Sequence[str]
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
    images: Sequence[ImageData]
    quotes: Sequence[QuoteData]
    created_at: datetime
    updated_at: datetime


class Items(CrudStore[ItemData, CreateItem, UpdateItem, ItemFilter], Protocol):
    """
    Операции хранения позиций
    """

    async def import_many(self, records: Sequence[ImportedItem]) -> int:
        """
        Добавляет позиции, ключей которых ещё нет, и возвращает их число
        """
        ...

    async def creator_stats(self, kinds: Collection[TitleKind] | None) -> Sequence[CreatorStats]:
        """
        Возвращает авторов с числом оценённых работ и средней оценкой
        """
        ...

    async def set_diary_entry(self, item_id: UUID, entry_id: UUID | None) -> None:
        """
        Запоминает запись дневника о завершении позиции
        """
        ...

    async def diary_entries(self) -> list[UUID]:
        """
        Возвращает записи дневника, на которые ссылаются позиции
        """
        ...

    async def forget_diary_entries(self, entry_ids: Collection[UUID]) -> int:
        """
        Убирает ссылки на удалённые записи дневника и возвращает число позиций
        """
        ...

    async def set_publication(self, item_id: UUID, publication_id: UUID | None) -> None:
        """
        Запоминает заготовку поста о позиции
        """
        ...

    async def publications(self) -> list[UUID]:
        """
        Возвращает заготовки постов, на которые ссылаются позиции
        """
        ...

    async def forget_publications(self, publication_ids: Collection[UUID]) -> int:
        """
        Убирает ссылки на удалённые заготовки и возвращает число позиций
        """
        ...


class Images(Protocol):
    """
    Операции хранения изображений позиций
    """

    async def create(self, record: ImageSlot) -> ImageData:
        """
        Сохраняет метаданные изображения
        """
        ...

    async def get(self, record_id: UUID) -> ImageData | None:
        """
        Читает изображение
        """
        ...

    async def update(self, record_id: UUID, record: UpdateImage) -> ImageData | None:
        """
        Меняет подпись или место изображения
        """
        ...

    async def delete_many(self, record_ids: Sequence[UUID]) -> int:
        """
        Удаляет изображения и возвращает их число
        """
        ...

    async def next_position(self, item_id: UUID) -> int:
        """
        Возвращает место для нового изображения в конце позиции
        """
        ...

    async def ids_for_items(self, item_ids: Sequence[UUID]) -> list[UUID]:
        """
        Возвращает изображения позиций
        """
        ...


class Quotes(Protocol):
    """
    Операции хранения цитат позиций
    """

    async def create(self, record: QuoteSlot) -> QuoteData:
        """
        Сохраняет цитату
        """
        ...

    async def get(self, record_id: UUID) -> QuoteData | None:
        """
        Читает цитату
        """
        ...

    async def update(self, record_id: UUID, record: UpdateQuote) -> QuoteData | None:
        """
        Меняет текст, источник или место цитаты
        """
        ...

    async def delete_many(self, record_ids: Sequence[UUID]) -> int:
        """
        Удаляет цитаты и возвращает их число
        """
        ...

    async def next_position(self, item_id: UUID) -> int:
        """
        Возвращает место для новой цитаты в конце позиции
        """
        ...

    async def set_diary_entry(self, quote_id: UUID, entry_id: UUID | None) -> None:
        """
        Запоминает запись дневника с цитатой
        """
        ...

    async def diary_entries(self) -> list[UUID]:
        """
        Возвращает записи дневника, на которые ссылаются цитаты
        """
        ...

    async def forget_diary_entries(self, entry_ids: Collection[UUID]) -> int:
        """
        Убирает ссылки на удалённые записи дневника и возвращает число цитат
        """
        ...
