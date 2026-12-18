"""
Операции с работами, изображениями, залами и развеской в PostgreSQL
"""

from collections.abc import Sequence
from typing import Any, Final, override
from uuid import UUID

from pydantic import BaseModel
from sqlalchemy import (
    ColumnElement,
    Select,
    Subquery,
    Uuid,
    exists,
    func,
    insert,
    select,
    type_coerce,
    update,
)
from sqlalchemy import delete as sql_delete
from sqlalchemy.dialects.postgresql import ARRAY, aggregate_order_by, array_agg, distinct_on
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from services.common.db.repository import Repository
from services.common.db.search import contains_text
from services.museum.db.ordering import place
from services.museum.models.work import Hall, HallWork, Work, WorkImage
from services.museum.schema.hall import HallFilter, StoredHall, UpdateHall, UpdateHangedWork
from services.museum.schema.work import (
    ImageSlot,
    StoredWork,
    StoredWorkChange,
    UpdateImage,
    WorkFilter,
)

POSITION: Final = "position"

type GroupRow = tuple[Any, int, UUID | None]


def covers() -> Subquery:
    """
    Обложка каждой работы с изображениями: изображение с наименьшим местом
    """
    return (
        select(WorkImage.work_id, WorkImage.id_.label("image_id"))
        .ext(distinct_on(WorkImage.work_id))
        .order_by(WorkImage.work_id, WorkImage.position, WorkImage.created_at)
        .subquery()
    )


def pictured() -> ColumnElement[bool]:
    """
    У работы есть хотя бы одно изображение
    """
    return exists().where(WorkImage.work_id == Work.id_)


def in_hall(hall_id: UUID) -> ColumnElement[bool]:
    """
    Работа висит в зале
    """
    return exists().where(HallWork.work_id == Work.id_, HallWork.hall_id == hall_id)


def same_text(column: ColumnElement[str | None], value: str) -> ColumnElement[bool]:
    """
    Значение колонки совпадает с текстом без учёта регистра
    """
    return func.lower(column) == value.lower()


class PositionedMixin:
    """
    Место нового элемента в конце списка своего владельца
    """

    _session: AsyncSession

    async def _next_position(self, statement: Select[tuple[int | None]]) -> int:
        """
        Вернуть место после наибольшего из выбранных
        """
        last = await self._session.scalar(statement)
        return 0 if last is None else last + 1


class WorkRepository(Repository[Work, UUID, StoredWork, StoredWorkChange, WorkFilter]):
    """
    Репозиторий работ и обзоров коллекции
    """

    table = Work

    async def locked(self, work_id: UUID) -> bool:
        """
        Заблокировать строку работы до конца транзакции и сообщить, есть ли она
        """
        statement = select(Work.id_).where(Work.id_ == work_id).with_for_update()
        return await self._session.scalar(statement) is not None

    async def image_ids(self, work_ids: Sequence[UUID]) -> list[UUID]:
        """
        Изображения указанных работ
        """
        if not work_ids:
            return []
        statement = select(WorkImage.id_).where(WorkImage.work_id.in_(work_ids))
        return list(await self._session.scalars(statement))

    async def count(self) -> int:
        """
        Число работ в коллекции
        """
        return await self._session.scalar(select(func.count()).select_from(Work)) or 0

    async def pictured_count(self) -> int:
        """
        Число работ, у которых есть изображение
        """
        statement = select(func.count()).select_from(Work).where(pictured())
        return await self._session.scalar(statement) or 0

    async def pictured_at(self, offset: int) -> Work | None:
        """
        Работа с изображением на месте offset в постоянном порядке по UUID
        """
        statement = select(Work).where(pictured()).order_by(Work.id_).offset(offset).limit(1)
        return await self._session.scalar(statement)

    async def random_pictured(self, exclude: UUID | None) -> Work | None:
        """
        Случайная работа с изображением, по возможности не exclude
        """
        statement = select(Work).where(pictured())
        if exclude is not None:
            statement = statement.where(Work.id_ != exclude)
        found = await self._session.scalar(statement.order_by(func.random()).limit(1))
        return found if found is not None or exclude is None else await self.get(exclude)

    async def authors(self) -> list[GroupRow]:
        """
        Авторы без учёта регистра написания
        """
        return await self._groups(Work.author, func.lower(Work.author))

    async def kinds(self) -> list[GroupRow]:
        """
        Виды работ
        """
        return await self._groups(Work.kind)

    async def tags(self) -> list[GroupRow]:
        """
        Теги работ
        """
        return await self._groups(func.unnest(Work.tags))

    async def centuries(self) -> list[GroupRow]:
        """
        Века работ
        """
        return await self._groups(Work.century)

    async def places(self) -> list[GroupRow]:
        """
        Места, где работы были увидены, без учёта регистра
        """
        return await self._groups(Work.seen_at, func.lower(Work.seen_at))

    async def _groups(
        self, key: ColumnElement[Any], group: ColumnElement[Any] | None = None
    ) -> list[GroupRow]:
        """
        Сгруппировать работы по ключу: значение, число работ и обложка последней
        добавленной работы с изображением; частые значения первыми
        """
        source = select(
            Work.id_.label("work_id"),
            Work.created_at.label("created_at"),
            key.label("key"),
            (key if group is None else group).label("group_key"),
        ).subquery()
        cover_of = covers()
        latest_cover = type_coerce(
            array_agg(aggregate_order_by(cover_of.c.image_id, source.c.created_at.desc())).filter(
                cover_of.c.image_id.is_not(None)
            ),
            ARRAY(Uuid),
        )[1]
        value = func.min(source.c.key)
        count = func.count()
        statement = (
            select(value, count, latest_cover)
            .select_from(source)
            .outerjoin(cover_of, cover_of.c.work_id == source.c.work_id)
            .where(source.c.key.is_not(None))
            .group_by(source.c.group_key)
            .order_by(count.desc(), value)
        )
        return [
            (name, total, cover) for name, total, cover in await self._session.execute(statement)
        ]

    @override
    def _apply_filters(self, statement: Select[Work], filters: WorkFilter) -> Select[Work]:
        """
        Добавить фильтры по виду, автору, тегу, веку, месту, залу и тексту
        """
        conditions = [
            Work.kind.in_(filters.kind) if filters.kind else None,
            same_text(Work.author, filters.author) if filters.author else None,
            Work.tags.contains([filters.tag]) if filters.tag else None,
            Work.century == filters.century if filters.century is not None else None,
            same_text(Work.seen_at, filters.seen_at) if filters.seen_at else None,
            in_hall(filters.hall_id) if filters.hall_id is not None else None,
            (
                contains_text((Work.title, Work.author, Work.notes, Work.seen_at), filters.search)
                if filters.search
                else None
            ),
        ]
        return statement.where(*(condition for condition in conditions if condition is not None))


class ImageRepository(
    PositionedMixin, Repository[WorkImage, UUID, ImageSlot, UpdateImage, BaseModel]
):
    """
    Репозиторий метаданных изображений работы
    """

    table = WorkImage

    async def next_position(self, work_id: UUID) -> int:
        """
        Место для нового изображения в конце работы
        """
        return await self._next_position(
            select(func.max(WorkImage.position)).where(WorkImage.work_id == work_id)
        )

    @override
    async def update(self, record_id: UUID, record: UpdateImage) -> WorkImage | None:
        """
        Изменить подпись; переданная position ставит изображение на это место

        Сначала блокируется работа, как при загрузке изображения: одновременные
        перестановки в одной работе идут по очереди и не блокируют друг друга взаимно.
        """
        work_id = await self._session.scalar(
            select(WorkImage.work_id).where(WorkImage.id_ == record_id)
        )
        if work_id is None:
            return None
        await self._session.execute(select(Work.id_).where(Work.id_ == work_id).with_for_update())
        entity = await self._session.get(WorkImage, record_id, with_for_update=True)
        if entity is None:
            return None
        values = record.model_dump(exclude_unset=True)
        index = values.pop(POSITION, None)
        for name, value in values.items():
            setattr(entity, name, value)
        if index is not None:
            await place(self._session, self._siblings(entity), entity, index)
        await self._session.flush()
        return entity

    def _siblings(self, entity: WorkImage) -> Select[tuple[WorkImage]]:
        """
        Другие изображения той же работы по порядку
        """
        return (
            select(WorkImage)
            .where(WorkImage.work_id == entity.work_id, WorkImage.id_ != entity.id_)
            .order_by(WorkImage.position, WorkImage.created_at)
        )


class HallRepository(PositionedMixin, Repository[Hall, UUID, StoredHall, UpdateHall, HallFilter]):
    """
    Репозиторий залов-подборок
    """

    table = Hall

    async def next_position(self) -> int:
        """
        Место для нового зала в конце списка
        """
        return await self._next_position(select(func.max(Hall.position)))

    async def locked(self, hall_id: UUID) -> bool:
        """
        Заблокировать строку зала до конца транзакции и сообщить, есть ли он
        """
        statement = select(Hall.id_).where(Hall.id_ == hall_id).with_for_update()
        return await self._session.scalar(statement) is not None

    async def summaries(self, hall_id: UUID | None = None) -> list[tuple[Hall, int, UUID | None]]:
        """
        Залы по порядку с числом работ и изображением-обложкой; hall_id — только этот зал

        Обложка — первое изображение выбранной работы-обложки, если она висит в зале,
        иначе первой работы зала.
        """
        cover_of = covers()
        chosen = (
            select(cover_of.c.image_id)
            .join(HallWork, HallWork.work_id == cover_of.c.work_id)
            .where(HallWork.hall_id == Hall.id_, cover_of.c.work_id == Hall.cover_work_id)
        )
        first = (
            select(cover_of.c.image_id)
            .join(HallWork, HallWork.work_id == cover_of.c.work_id)
            .where(HallWork.hall_id == Hall.id_)
            .order_by(HallWork.position, HallWork.created_at)
            .limit(1)
        )
        works = select(func.count()).where(HallWork.hall_id == Hall.id_)
        statement = select(
            Hall,
            works.scalar_subquery(),
            func.coalesce(chosen.scalar_subquery(), first.scalar_subquery()),
        ).order_by(Hall.position, Hall.created_at)
        if hall_id is not None:
            statement = statement.where(Hall.id_ == hall_id)
        return [
            (hall, total, cover) for hall, total, cover in await self._session.execute(statement)
        ]

    @override
    async def update(self, record_id: UUID, record: UpdateHall) -> Hall | None:
        """
        Изменить зал; переданная position ставит зал на это место среди остальных

        Перестановка сначала блокирует все залы в порядке UUID: одновременные
        перестановки идут по очереди и не блокируют друг друга взаимно.
        """
        if POSITION in record.model_fields_set:
            await self._session.execute(select(Hall.id_).order_by(Hall.id_).with_for_update())
        entity = await self._session.get(Hall, record_id, with_for_update=True)
        if entity is None:
            return None
        values = record.model_dump(exclude_unset=True)
        index = values.pop(POSITION, None)
        for name, value in values.items():
            setattr(entity, name, value)
        if index is not None:
            siblings = (
                select(Hall).where(Hall.id_ != entity.id_).order_by(Hall.position, Hall.created_at)
            )
            await place(self._session, siblings, entity, index)
        await self._session.flush()
        return entity


class ExhibitRepository(PositionedMixin):
    """
    Развеска работ по залам: какая работа в каком зале, на каком месте и с какой подписью
    """

    def __init__(self, session: AsyncSession) -> None:
        """
        Привязать репозиторий к сессии
        """
        self._session = session

    async def hang(self, hall_id: UUID, work_id: UUID, caption: str | None) -> bool:
        """
        Повесить работу в конец зала; если она уже там, ничего не менять

        Вызывающий блокирует строку зала, чтобы одновременные добавления не
        получили одно место. Возвращает, была ли работа добавлена сейчас.
        """
        if await self._get(hall_id, work_id) is not None:
            return False
        position = await self._next_position(
            select(func.max(HallWork.position)).where(HallWork.hall_id == hall_id)
        )
        await self._session.execute(
            insert(HallWork).values(
                hall_id=hall_id, work_id=work_id, position=position, caption=caption
            )
        )
        return True

    async def update(self, hall_id: UUID, work_id: UUID, record: UpdateHangedWork) -> bool:
        """
        Изменить подпись или место работы в зале и сообщить, висит ли она там
        """
        entity = await self._get(hall_id, work_id, lock=True)
        if entity is None:
            return False
        values = record.model_dump(exclude_unset=True)
        index = values.pop(POSITION, None)
        for name, value in values.items():
            setattr(entity, name, value)
        if index is not None:
            siblings = (
                select(HallWork)
                .where(HallWork.hall_id == hall_id, HallWork.work_id != work_id)
                .order_by(HallWork.position, HallWork.created_at)
            )
            await place(self._session, siblings, entity, index)
        await self._session.flush()
        return True

    async def remove(self, hall_id: UUID, work_id: UUID) -> bool:
        """
        Снять работу из зала и сообщить, висела ли она там; снятая обложка зала сбрасывается
        """
        statement = (
            sql_delete(HallWork)
            .where(HallWork.hall_id == hall_id, HallWork.work_id == work_id)
            .returning(HallWork.work_id)
        )
        if await self._session.scalar(statement) is None:
            return False
        await self._session.execute(
            update(Hall)
            .where(Hall.id_ == hall_id, Hall.cover_work_id == work_id)
            .values(cover_work_id=None)
        )
        return True

    async def exhibits(self, hall_id: UUID) -> list[tuple[HallWork, Work]]:
        """
        Работы зала по порядку развески
        """
        statement = (
            select(HallWork, Work)
            .join(Work, Work.id_ == HallWork.work_id)
            .where(HallWork.hall_id == hall_id)
            .order_by(HallWork.position, HallWork.created_at)
            .options(selectinload(Work.images), selectinload(Work.hall_links))
        )
        return [(link, work) for link, work in await self._session.execute(statement)]

    async def _get(self, hall_id: UUID, work_id: UUID, *, lock: bool = False) -> HallWork | None:
        """
        Прочитать работу в зале, при необходимости заблокировав строку
        """
        return await self._session.get(HallWork, (hall_id, work_id), with_for_update=lock)
