"""
Контракты хранения, нужные сценариям Diary
"""

from collections.abc import Mapping, Sequence
from datetime import date, datetime
from typing import Any, NamedTuple, Protocol
from uuid import UUID

from pydantic import BaseModel

from services.common.crud import CrudStore
from services.diary.schema.entry import (
    CreateEntry,
    EntryFilter,
    PhotoSlot,
    UpdateEntry,
    UpdatePhoto,
)
from services.diary.schema.template import CreateTemplate, UpdateTemplate


class MonthDay(NamedTuple):
    """
    День года без привязки к году
    """

    month: int
    day: int


class PhotoData(Protocol):
    """
    Метаданные фотографии независимо от способа хранения
    """

    id_: UUID
    entry_id: UUID
    content_type: str
    size: int
    caption: str | None
    position: int
    tags: Sequence[str]
    sha256: str | None
    day_cover: bool
    created_at: datetime


class EntryData(Protocol):
    """
    Поля записи дневника независимо от способа хранения
    """

    id_: UUID
    entry_date: date
    title: str | None
    text: str | None
    template_id: UUID | None
    values: Mapping[str, Any]
    photos: Sequence[PhotoData]
    created_at: datetime
    updated_at: datetime


class TemplateData(Protocol):
    """
    Поля шаблона особой записи независимо от способа хранения
    """

    id_: UUID
    name: str
    fields: Sequence[Mapping[str, Any]]
    show_in_memories: bool
    required_media: str | None
    display: str
    title_pattern: str | None
    follow_up_template_id: UUID | None
    created_at: datetime
    updated_at: datetime


class Templates(CrudStore[TemplateData, CreateTemplate, UpdateTemplate, BaseModel], Protocol):
    """
    Операции хранения шаблонов особых записей
    """

    async def all(self) -> Sequence[TemplateData]:
        """
        Возвращает все шаблоны по алфавиту
        """
        ...

    async def entries_count(self, record_id: UUID) -> int:
        """
        Возвращает число записей по шаблону
        """
        ...


class Entries(CrudStore[EntryData, CreateEntry, UpdateEntry, EntryFilter], Protocol):
    """
    Операции хранения записей дневника
    """

    async def lock_day(self, entry_id: UUID) -> date | None:
        """
        Возвращает дату записи и блокирует её день до конца транзакции
        """
        ...

    async def between(self, date_from: date, date_to: date) -> Sequence[EntryData]:
        """
        Возвращает записи диапазона дат включительно по возрастанию даты
        """
        ...

    async def on_days(self, days: Sequence[MonthDay], before: date) -> Sequence[EntryData]:
        """
        Возвращает записи для воспоминаний раньше даты, попавшие на дни года, новые первыми
        """
        ...

    async def random(self, limit: int) -> Sequence[EntryData]:
        """
        Возвращает случайные записи для воспоминаний
        """
        ...

    async def existing(self, ids: Sequence[UUID]) -> list[UUID]:
        """
        Возвращает те из переданных UUID, записи которых ещё есть
        """
        ...


class Photos(Protocol):
    """
    Операции хранения метаданных фотографий
    """

    async def create(self, record: PhotoSlot) -> PhotoData:
        """
        Сохраняет фотографию
        """
        ...

    async def get(self, record_id: UUID) -> PhotoData | None:
        """
        Читает фотографию
        """
        ...

    async def update(self, record_id: UUID, record: UpdatePhoto) -> PhotoData | None:
        """
        Обновляет подпись и место фотографии
        """
        ...

    async def delete_many(self, record_ids: Sequence[UUID]) -> int:
        """
        Удаляет фотографии
        """
        ...

    async def next_position(self, entry_id: UUID) -> int:
        """
        Возвращает место для новой фотографии записи
        """
        ...

    async def set_day_cover(self, day: date, record_id: UUID) -> None:
        """
        Отмечает фотографию обложкой дня и снимает отметку с остальных фото этого дня
        """
        ...

    async def clear_day_cover(self, entry_id: UUID) -> None:
        """
        Снимает отметку обложки дня с фотографий записи
        """
        ...

    async def ids_for_entries(self, entry_ids: Sequence[UUID]) -> list[UUID]:
        """
        Возвращает фотографии записей
        """
        ...

    async def with_tag(self, tag: str, limit: int) -> Sequence[tuple[PhotoData, date]]:
        """
        Возвращает фотографии с тегом и даты их записей, новые записи первыми
        """
        ...

    async def tag_usage(self) -> Sequence[tuple[str, int]]:
        """
        Возвращает теги и число фотографий с каждым
        """
        ...

    async def same_in_day(self, day: date, sha256: str) -> UUID | None:
        """
        Возвращает фотографию дня с таким же хешем файла
        """
        ...

    async def without_sha256(self) -> list[UUID]:
        """
        Возвращает фотографии, у которых хеш файла ещё не посчитан
        """
        ...

    async def set_sha256(self, record_id: UUID, sha256: str) -> None:
        """
        Сохраняет хеш файла фотографии
        """
        ...
