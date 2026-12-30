"""
Контракты хранения, нужные сценариям Publications
"""

from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Protocol
from uuid import UUID

from services.common.crud import CrudStore
from services.common.diary.delivery import DiaryNote, RememberEntry
from services.publications.enums import PublicationKind, PublicationStatus, VersionSource
from services.publications.schema.publication import (
    CreatePublication,
    IllustrationSlot,
    PublicationFilter,
    PublishedState,
    QuoteSlot,
    StoredVersion,
    UpdateIllustration,
    UpdatePublication,
    UpdateQuote,
)


class IllustrationData(Protocol):
    """
    Метаданные иллюстрации независимо от способа хранения
    """

    id_: UUID
    publication_id: UUID
    content_type: str
    size: int
    caption: str | None
    position: int
    source_key: str | None
    created_at: datetime


class QuoteData(Protocol):
    """
    Цитата независимо от способа хранения
    """

    id_: UUID
    publication_id: UUID
    text: str
    source: str | None
    position: int
    created_at: datetime


class PublicationData(Protocol):
    """
    Поля публикации независимо от способа хранения
    """

    id_: UUID
    title: str | None
    text: str
    plan: Sequence[Mapping[str, object]]
    status: PublicationStatus
    kind: PublicationKind
    post_url: str | None
    published_at: datetime | None
    diary_entry_id: UUID | None
    source_key: str | None
    source_type: str | None
    tags: Sequence[str]
    illustrations: Sequence[IllustrationData]
    quotes: Sequence[QuoteData]
    created_at: datetime
    updated_at: datetime


class VersionData(Protocol):
    """
    Версия текста независимо от способа хранения
    """

    id_: UUID
    publication_id: UUID
    text: str
    source: VersionSource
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

    async def by_source(self, source_key: str) -> PublicationData | None:
        """
        Читает публикацию, созданную из указанного источника
        """
        ...

    async def set_text(self, publication_id: UUID, text: str) -> None:
        """
        Заменяет текст публикации
        """
        ...

    async def set_published(self, publication_id: UUID, state: PublishedState) -> None:
        """
        Записывает отметку «выложено»
        """
        ...

    async def set_diary_entry(self, publication_id: UUID, entry_id: UUID | None) -> None:
        """
        Запоминает запись дневника публикации
        """
        ...

    async def diary_entries(self) -> list[UUID]:
        """
        Возвращает записи дневника, на которые ссылаются публикации
        """
        ...

    async def forget_diary_entries(self, entry_ids: Collection[UUID]) -> int:
        """
        Убирает ссылки на указанные записи дневника
        """
        ...

    async def existing(self, publication_ids: Sequence[UUID]) -> list[UUID]:
        """
        Возвращает те из публикаций, которые ещё есть
        """
        ...

    async def tags(self) -> list[tuple[str, int]]:
        """
        Возвращает теги публикаций и число публикаций с каждым, частые первыми
        """
        ...

    async def source_types(self) -> list[tuple[str, int]]:
        """
        Возвращает типы источников с числом публикаций, частые первыми
        """
        ...

    async def set_source_types(self, types: Mapping[UUID, str]) -> int:
        """
        Записывает типы источников, не меняя время изменения, и возвращает число изменённых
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

    async def by_source(self, publication_id: UUID, source_key: str) -> IllustrationData | None:
        """
        Читает иллюстрацию публикации, перенесённую из указанного источника
        """
        ...

    async def update(self, record_id: UUID, record: UpdateIllustration) -> IllustrationData | None:
        """
        Меняет место или подпись иллюстрации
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

    async def ids_for(self, publication_ids: Sequence[UUID]) -> list[UUID]:
        """
        Возвращает иллюстрации публикаций
        """
        ...


class Quotes(Protocol):
    """
    Операции хранения цитат
    """

    async def create(self, record: QuoteSlot) -> QuoteData:
        """
        Сохраняет цитату
        """
        ...

    async def by_source(self, publication_id: UUID, source_key: str) -> QuoteData | None:
        """
        Читает цитату публикации, перенесённую из указанного источника
        """
        ...

    async def update(self, record_id: UUID, record: UpdateQuote) -> QuoteData | None:
        """
        Меняет цитату
        """
        ...

    async def delete_many(self, record_ids: Sequence[UUID]) -> int:
        """
        Удаляет цитаты
        """
        ...

    async def next_position(self, publication_id: UUID) -> int:
        """
        Возвращает место для новой цитаты
        """
        ...


class Versions(Protocol):
    """
    Операции хранения версий текста
    """

    async def create(self, record: StoredVersion) -> VersionData:
        """
        Сохраняет версию
        """
        ...

    async def get(self, record_id: UUID) -> VersionData | None:
        """
        Читает версию
        """
        ...

    async def latest(self, publication_id: UUID) -> VersionData | None:
        """
        Возвращает последнюю версию публикации
        """
        ...

    async def for_publication(self, publication_id: UUID) -> list[VersionData]:
        """
        Возвращает версии публикации от новых к старым
        """
        ...


@dataclass(frozen=True, slots=True)
class PublicationStores:
    """
    Репозитории Publications одной транзакции
    """

    publications: Publications
    illustrations: Illustrations
    quotes: Quotes
    versions: Versions


class DiaryNotes(Protocol):
    """
    Доставка записей о публикациях в дневник
    """

    async def deliver(
        self, note: DiaryNote, entry_id: UUID | None, remember: RememberEntry
    ) -> UUID:
        """
        Создаёт или дополняет запись и возвращает её UUID; повтор запись не дублирует
        """
        ...

    async def gone(self, linked: Sequence[UUID]) -> set[UUID]:
        """
        Возвращает записи из переданных, которых в дневнике уже нет
        """
        ...
