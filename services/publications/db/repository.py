"""
Операции с публикациями, иллюстрациями, цитатами, версиями в PostgreSQL
"""

from collections import defaultdict
from collections.abc import Collection, Mapping, Sequence
from typing import Final, override
from uuid import UUID

from pydantic import BaseModel
from sqlalchemy import ColumnElement, Select, func, not_, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from services.common.db.links import ExternalLinks
from services.common.db.ordering import PositionedMixin
from services.common.db.repository import Repository
from services.publications.enums import SourceKind
from services.publications.models.publication import (
    Illustration,
    Publication,
    Quote,
    TextVersion,
)
from services.publications.schema.publication import (
    CreatePublication,
    IllustrationSlot,
    PublicationFilter,
    PublishedState,
    QuoteSlot,
    StoredVersion,
    TextChange,
    UpdateIllustration,
    UpdatePublication,
    UpdateQuote,
)

# Публикации из другого сервиса: ключ источника начинается с имени сервиса
LINKED_SOURCES: Final[dict[SourceKind, ColumnElement[bool]]] = {
    kind: Publication.source_key.startswith(f"{kind}:")
    for kind in (SourceKind.TRACKER, SourceKind.NOTES)
}
# Условие отбора по виду источника; «свои» — все, что не пришли из трекера или заметок,
# так же их раскладывает Web UI
SOURCE_CONDITIONS: Final[dict[SourceKind, ColumnElement[bool]]] = {
    **LINKED_SOURCES,
    SourceKind.NONE: or_(Publication.source_key.is_(None), not_(or_(*LINKED_SOURCES.values()))),
}


# Поля, правка которых не меняет время изменения: теги раскладывают публикацию, а не правят её
QUIET_FIELDS: Final = frozenset({"tags"})


class SourcedMixin:
    """
    Поиск элемента публикации, перенесённого из внешнего источника
    """

    table: type[Illustration] | type[Quote]
    _session: AsyncSession

    async def by_source(self, publication_id: UUID, source_key: str) -> Illustration | Quote | None:
        """
        Прочитать элемент публикации, перенесённый из указанного источника
        """
        return await self._session.scalar(
            select(self.table).where(
                self.table.publication_id == publication_id, self.table.source_key == source_key
            )
        )


class PublicationRepository(
    Repository[Publication, UUID, CreatePublication, UpdatePublication, PublicationFilter]
):
    """
    Репозиторий публикаций
    """

    table = Publication

    def __init__(self, session: AsyncSession) -> None:
        """
        Привязать репозиторий к сессии и подготовить ссылки на записи дневника
        """
        super().__init__(session)
        self._diary = ExternalLinks(
            session, Publication.id_, Publication.diary_entry_id, Publication.updated_at
        )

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

    async def by_source(self, source_key: str) -> Publication | None:
        """
        Прочитать публикацию, созданную из указанного источника
        """
        return await self._session.scalar(
            select(self.table).where(self.table.source_key == source_key)
        )

    async def set_text(self, publication_id: UUID, text: str) -> None:
        """
        Заменить текст публикации
        """
        await super().update(publication_id, TextChange(text=text))

    async def set_published(self, publication_id: UUID, state: PublishedState) -> None:
        """
        Записать отметку «выложено»
        """
        await super().update(publication_id, state)

    async def set_diary_entry(self, publication_id: UUID, entry_id: UUID | None) -> None:
        """
        Запомнить запись дневника, не трогая время изменения публикации
        """
        await self._diary.set(publication_id, entry_id)

    async def diary_entries(self) -> list[UUID]:
        """
        Записи дневника, на которые ссылаются публикации
        """
        return await self._diary.linked()

    async def forget_diary_entries(self, entry_ids: Collection[UUID]) -> int:
        """
        Убрать ссылки на удалённые записи дневника
        """
        return await self._diary.forget(entry_ids)

    async def existing(self, publication_ids: Sequence[UUID]) -> list[UUID]:
        """
        Вернуть те из публикаций, которые ещё есть
        """
        if not publication_ids:
            return []
        statement = select(self.table.id_).where(self.table.id_.in_(publication_ids))
        return list(await self._session.scalars(statement))

    @override
    async def update(self, record_id: UUID, record: UpdatePublication) -> Publication | None:
        """
        Обновить переданные поля; правка одних тегов сохраняет время изменения

        Иначе отметка тега поднимала бы старую публикацию в начало списка.
        """
        values = record.model_dump(exclude_unset=True)
        if not values or not values.keys() <= QUIET_FIELDS:
            return await super().update(record_id, record)
        statement = (
            update(self.table)
            .where(self.table.id_ == record_id)
            .values(**values, updated_at=self.table.updated_at)
            .returning(self.table)
            .execution_options(populate_existing=True)
        )
        return (await self._session.scalars(statement)).one_or_none()

    async def tags(self) -> list[tuple[str, int]]:
        """
        Посчитать публикации с каждым тегом: частые теги первыми
        """
        tags = select(func.unnest(self.table.tags).label("tag")).subquery()
        count = func.count().label("count")
        statement = (
            select(tags.c.tag, count).group_by(tags.c.tag).order_by(count.desc(), tags.c.tag)
        )
        return [(name, total) for name, total in await self._session.execute(statement)]

    async def source_types(self) -> list[tuple[str, int]]:
        """
        Посчитать публикации каждого типа источника: частые типы первыми
        """
        count = func.count().label("count")
        statement = (
            select(self.table.source_type, count)
            .where(self.table.source_type.is_not(None))
            .group_by(self.table.source_type)
            .order_by(count.desc(), self.table.source_type)
        )
        return [(name, total) for name, total in await self._session.execute(statement)]

    async def set_source_types(self, types: Mapping[UUID, str]) -> int:
        """
        Записать типы источников, не трогая время изменения; вернуть число изменённых публикаций
        """
        by_type: defaultdict[str, list[UUID]] = defaultdict(list)
        for publication_id, source_type in types.items():
            by_type[source_type].append(publication_id)
        changed = 0
        for source_type, publication_ids in by_type.items():
            result = await self._session.execute(
                update(self.table)
                .where(
                    self.table.id_.in_(publication_ids),
                    self.table.source_type.is_distinct_from(source_type),
                )
                .values(source_type=source_type, updated_at=self.table.updated_at)
            )
            changed += result.rowcount
        return changed

    @override
    def _apply_filters(
        self, statement: Select[Publication], filters: PublicationFilter
    ) -> Select[Publication]:
        """
        Отобрать публикации по стадиям, виду, источнику, его типу и тегу
        """
        if filters.status:
            statement = statement.where(self.table.status.in_(filters.status))
        if filters.kind is not None:
            statement = statement.where(self.table.kind == filters.kind)
        if filters.source is not None:
            statement = statement.where(SOURCE_CONDITIONS[filters.source])
        if filters.source_type is not None:
            statement = statement.where(self.table.source_type == filters.source_type)
        if filters.tag is not None:
            statement = statement.where(self.table.tags.contains([filters.tag]))
        return statement


class PublicationPartMixin(PositionedMixin):
    """
    Порядок элементов внутри публикации
    """

    owner = "publication_id"
    owner_key = Publication.id_


class IllustrationRepository(
    PublicationPartMixin,
    SourcedMixin,
    Repository[Illustration, UUID, IllustrationSlot, UpdateIllustration, BaseModel],
):
    """
    Репозиторий метаданных иллюстраций
    """

    table = Illustration

    @override
    async def update(self, record_id: UUID, record: UpdateIllustration) -> Illustration | None:
        """
        Изменить подпись; переданная position ставит иллюстрацию на это место в альбоме
        """
        return await self.update_placed(record_id, record)

    async def ids_for(self, publication_ids: Sequence[UUID]) -> list[UUID]:
        """
        Вернуть UUID иллюстраций указанных публикаций
        """
        if not publication_ids:
            return []
        statement = select(self.table.id_).where(self.table.publication_id.in_(publication_ids))
        return list(await self._session.scalars(statement))


class QuoteRepository(
    PublicationPartMixin, SourcedMixin, Repository[Quote, UUID, QuoteSlot, UpdateQuote, BaseModel]
):
    """
    Репозиторий цитат
    """

    table = Quote

    @override
    async def update(self, record_id: UUID, record: UpdateQuote) -> Quote | None:
        """
        Изменить текст или источник; переданная position ставит цитату на это место
        """
        return await self.update_placed(record_id, record)


class NewestFirstMixin:
    """
    Записи публикации от новых к старым
    """

    table: type[TextVersion]
    _session: AsyncSession

    def _newest_first(self, publication_id: UUID) -> Select:
        """
        Запрос записей публикации от новых к старым
        """
        return (
            select(self.table)
            .where(self.table.publication_id == publication_id)
            .order_by(self.table.created_at.desc(), self.table.id_.desc())
        )

    async def for_publication(self, publication_id: UUID) -> list:
        """
        Вернуть записи публикации от новых к старым
        """
        return list(await self._session.scalars(self._newest_first(publication_id)))


class VersionRepository(
    NewestFirstMixin, Repository[TextVersion, UUID, StoredVersion, BaseModel, BaseModel]
):
    """
    Репозиторий версий текста
    """

    table = TextVersion

    async def latest(self, publication_id: UUID) -> TextVersion | None:
        """
        Вернуть последнюю версию публикации
        """
        return await self._session.scalar(self._newest_first(publication_id).limit(1))
