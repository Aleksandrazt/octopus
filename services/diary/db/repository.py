"""
Операции с записями и фотографиями дневника в PostgreSQL
"""

from collections.abc import Sequence
from datetime import date
from typing import Final, override
from uuid import UUID

from pydantic import BaseModel
from sqlalchemy import Select, extract, func, or_, select, tuple_, update

from services.common.db.ordering import PositionedMixin
from services.common.db.repository import Repository
from services.diary.contracts import MonthDay
from services.diary.models.entry import DiaryEntry, DiaryPhoto, DiaryTemplate
from services.diary.schema.entry import (
    CreateEntry,
    EntryFilter,
    PhotoSlot,
    UpdateEntry,
    UpdatePhoto,
)
from services.diary.schema.template import CreateTemplate, UpdateTemplate

# Пространство рекомендательных блокировок дневника: второй ключ — порядковый номер дня
DAY_LOCK_NAMESPACE: Final = 0x0D1A


class EntryRepository(Repository[DiaryEntry, UUID, CreateEntry, UpdateEntry, EntryFilter]):
    """
    Репозиторий записей дневника
    """

    table = DiaryEntry

    def _memories(self) -> Select[tuple[DiaryEntry]]:
        """
        Запрос записей для воспоминаний: только обычные записи, без записей по шаблонам

        У записей по шаблонам часто нет своего текста и заголовка, в подборке они пустые.
        """
        return select(self.table).where(self.table.template_id.is_(None))

    async def existing(self, ids: Sequence[UUID]) -> list[UUID]:
        """
        Вернуть те из переданных UUID, записи которых ещё есть
        """
        if not ids:
            return []
        statement = select(self.table.id_).where(self.table.id_.in_(ids))
        return list(await self._session.scalars(statement))

    async def lock_day(self, entry_id: UUID) -> date | None:
        """
        Вернуть дату записи и заблокировать её день до конца транзакции

        Блокировка дня не даёт двум одновременным загрузкам одного файла в разные записи
        этого дня обе пройти проверку дублей.
        """
        statement = (
            select(self.table.entry_date).where(self.table.id_ == entry_id).with_for_update()
        )
        day = await self._session.scalar(statement)
        if day is not None:
            await self._session.execute(
                select(func.pg_advisory_xact_lock(DAY_LOCK_NAMESPACE, day.toordinal()))
            )
        return day

    async def between(self, date_from: date, date_to: date) -> list[DiaryEntry]:
        """
        Вернуть записи диапазона дат включительно в порядке дат и создания
        """
        statement = (
            select(self.table)
            .where(self.table.entry_date.between(date_from, date_to))
            .order_by(self.table.entry_date, self.table.created_at, self.table.id_)
        )
        return list(await self._session.scalars(statement))

    async def on_days(self, days: Sequence[MonthDay], before: date) -> list[DiaryEntry]:
        """
        Вернуть записи прошлых дат, совпавшие по месяцу и дню, новые первыми
        """
        if not days:
            return []
        month_day = tuple_(
            extract("month", self.table.entry_date), extract("day", self.table.entry_date)
        )
        statement = (
            self._memories()
            .where(self.table.entry_date < before)
            .where(or_(*(month_day == tuple_(day.month, day.day) for day in days)))
            .order_by(self.table.entry_date.desc(), self.table.created_at, self.table.id_)
        )
        return list(await self._session.scalars(statement))

    async def random(self, limit: int) -> list[DiaryEntry]:
        """
        Вернуть случайные записи; на личном объёме дневника сортировка random() дешева
        """
        statement = self._memories().order_by(func.random()).limit(limit)
        return list(await self._session.scalars(statement))

    @override
    def _apply_filters(
        self, statement: Select[DiaryEntry], filters: EntryFilter
    ) -> Select[DiaryEntry]:
        """
        Ограничить записи диапазоном дат
        """
        if filters.date_from is not None:
            statement = statement.where(self.table.entry_date >= filters.date_from)
        if filters.date_to is not None:
            statement = statement.where(self.table.entry_date <= filters.date_to)
        if filters.template_id is not None:
            statement = statement.where(self.table.template_id == filters.template_id)
        return statement


class TemplateRepository(
    Repository[DiaryTemplate, UUID, CreateTemplate, UpdateTemplate, BaseModel]
):
    """
    Репозиторий шаблонов особых записей
    """

    table = DiaryTemplate

    async def all(self) -> list[DiaryTemplate]:
        """
        Вернуть все шаблоны по алфавиту без учёта регистра
        """
        statement = select(self.table).order_by(func.lower(self.table.name), self.table.id_)
        return list(await self._session.scalars(statement))

    async def entries_count(self, record_id: UUID) -> int:
        """
        Посчитать записи по шаблону
        """
        statement = select(func.count()).where(DiaryEntry.template_id == record_id)
        return await self._session.scalar(statement) or 0


class PhotoRepository(
    PositionedMixin, Repository[DiaryPhoto, UUID, PhotoSlot, UpdatePhoto, BaseModel]
):
    """
    Репозиторий метаданных фотографий; порядок фото записи — сплошная нумерация с нуля
    """

    table = DiaryPhoto
    owner = "entry_id"
    owner_key = DiaryEntry.id_

    @override
    async def update(self, record_id: UUID, record: UpdatePhoto) -> DiaryPhoto | None:
        """
        Изменить подпись и теги; переданная position ставит фото на это место в записи
        """
        return await self.update_placed(record_id, record)

    async def set_day_cover(self, day: date, record_id: UUID) -> None:
        """
        Отметить фото обложкой дня, сняв отметку с остальных фото записей этой даты
        """
        day_photos = (
            select(self.table.id_)
            .join(DiaryEntry, DiaryEntry.id_ == self.table.entry_id)
            .where(DiaryEntry.entry_date == day)
        )
        await self._session.execute(
            update(self.table)
            .where(self.table.id_.in_(day_photos))
            .values(day_cover=self.table.id_ == record_id)
        )

    async def clear_day_cover(self, entry_id: UUID) -> None:
        """
        Снять отметку обложки дня с фото записи
        """
        await self._session.execute(
            update(self.table)
            .where(self.table.entry_id == entry_id, self.table.day_cover)
            .values(day_cover=False)
        )

    async def ids_for_entries(self, entry_ids: Sequence[UUID]) -> list[UUID]:
        """
        Вернуть UUID фотографий указанных записей
        """
        if not entry_ids:
            return []
        statement = select(self.table.id_).where(self.table.entry_id.in_(entry_ids))
        return list(await self._session.scalars(statement))

    async def with_tag(self, tag: str, limit: int) -> list[tuple[DiaryPhoto, date]]:
        """
        Вернуть фотографии с тегом и даты их записей: новые записи первыми
        """
        statement = (
            select(self.table, DiaryEntry.entry_date)
            .join(DiaryEntry, DiaryEntry.id_ == self.table.entry_id)
            .where(self.table.tags.contains([tag]))
            .order_by(DiaryEntry.entry_date.desc(), self.table.entry_id, self.table.position)
            .limit(limit)
        )
        return [(photo, entry_date) for photo, entry_date in await self._session.execute(statement)]

    async def tag_usage(self) -> list[tuple[str, int]]:
        """
        Посчитать фотографии с каждым тегом: частые теги первыми
        """
        tags = select(func.unnest(self.table.tags).label("tag")).subquery()
        count = func.count().label("count")
        statement = (
            select(tags.c.tag, count).group_by(tags.c.tag).order_by(count.desc(), tags.c.tag)
        )
        return [(name, total) for name, total in await self._session.execute(statement)]

    async def same_in_day(self, day: date, sha256: str) -> UUID | None:
        """
        Вернуть первую фотографию дня с таким же хешем файла
        """
        statement = (
            select(self.table.id_)
            .join(DiaryEntry, DiaryEntry.id_ == self.table.entry_id)
            .where(DiaryEntry.entry_date == day, self.table.sha256 == sha256)
            .order_by(self.table.created_at, self.table.id_)
            .limit(1)
        )
        return await self._session.scalar(statement)

    async def without_sha256(self) -> list[UUID]:
        """
        Вернуть фотографии, у которых хеш файла ещё не посчитан
        """
        statement = select(self.table.id_).where(self.table.sha256.is_(None))
        return list(await self._session.scalars(statement))

    async def set_sha256(self, record_id: UUID, sha256: str) -> None:
        """
        Сохранить хеш файла фотографии
        """
        await self._session.execute(
            update(self.table).where(self.table.id_ == record_id).values(sha256=sha256)
        )
