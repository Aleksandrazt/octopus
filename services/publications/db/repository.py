"""
Операции с публикациями, иллюстрациями и проверками в PostgreSQL
"""

from collections.abc import Sequence
from typing import override
from uuid import UUID

from pydantic import BaseModel
from sqlalchemy import Select, func, select

from services.common.db.repository import Repository
from services.publications.models.publication import Illustration, Publication, Review
from services.publications.schema.publication import (
    CreatePublication,
    IllustrationSlot,
    PublicationFilter,
    ScheduleState,
    StoredReview,
    UpdateIllustration,
    UpdatePublication,
)


class PublicationRepository(
    Repository[Publication, UUID, CreatePublication, UpdatePublication, PublicationFilter]
):
    """
    Репозиторий публикаций
    """

    table = Publication

    async def locked(self, publication_id: UUID) -> Publication | None:
        """
        Прочитать публикацию и заблокировать её до конца транзакции
        """
        statement = (
            select(self.table)
            .where(self.table.id_ == publication_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return await self._session.scalar(statement)

    async def locked_many(self, publication_ids: Sequence[UUID]) -> list[Publication]:
        """
        Прочитать и заблокировать несколько публикаций
        """
        if not publication_ids:
            return []
        statement = (
            select(self.table)
            .where(self.table.id_.in_(publication_ids))
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return list(await self._session.scalars(statement))

    async def set_state(self, publication_id: UUID, state: ScheduleState) -> None:
        """
        Записать переданные поля состояния планирования
        """
        await super().update(publication_id, state)

    @override
    def _apply_filters(
        self, statement: Select[Publication], filters: PublicationFilter
    ) -> Select[Publication]:
        """
        Отобрать публикации по состояниям
        """
        if filters.status:
            statement = statement.where(self.table.status.in_(filters.status))
        return statement


class IllustrationRepository(
    Repository[Illustration, UUID, IllustrationSlot, UpdateIllustration, BaseModel]
):
    """
    Репозиторий метаданных иллюстраций
    """

    table = Illustration

    async def next_position(self, publication_id: UUID) -> int:
        """
        Вернуть место после последней иллюстрации публикации
        """
        statement = select(func.coalesce(func.max(self.table.position) + 1, 0)).where(
            self.table.publication_id == publication_id
        )
        return await self._session.scalar(statement) or 0

    async def count(self, publication_id: UUID) -> int:
        """
        Вернуть число иллюстраций публикации
        """
        statement = select(func.count()).where(self.table.publication_id == publication_id)
        return await self._session.scalar(statement) or 0

    async def ids_for(self, publication_ids: Sequence[UUID]) -> list[UUID]:
        """
        Вернуть UUID иллюстраций указанных публикаций
        """
        if not publication_ids:
            return []
        statement = select(self.table.id_).where(self.table.publication_id.in_(publication_ids))
        return list(await self._session.scalars(statement))


class ReviewRepository(Repository[Review, UUID, StoredReview, BaseModel, BaseModel]):
    """
    Репозиторий результатов AI-проверок
    """

    table = Review

    async def for_publication(self, publication_id: UUID) -> list[Review]:
        """
        Вернуть проверки публикации от новых к старым
        """
        statement = (
            select(self.table)
            .where(self.table.publication_id == publication_id)
            .order_by(self.table.created_at.desc(), self.table.id_.desc())
        )
        return list(await self._session.scalars(statement))
