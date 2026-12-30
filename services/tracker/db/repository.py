"""
Операции с позициями трекера, их кадрами, файлами, цитатами, заметками и прохождениями в PostgreSQL
"""

from collections.abc import Collection, Sequence
from itertools import batched
from typing import Final, override
from uuid import UUID

from pydantic import BaseModel
from sqlalchemy import Select, func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from services.common.db.links import ExternalLinks
from services.common.db.ordering import PositionedMixin
from services.common.db.repository import Repository
from services.common.db.search import contains_text
from services.tracker.enums import PlaybackState, TitleKind
from services.tracker.episodes import EpisodeNumber
from services.tracker.models.item import (
    TrackedImage,
    TrackedItem,
    TrackedMedia,
    TrackedNote,
    TrackedPass,
    TrackedQuote,
)
from services.tracker.schema.item import (
    CreateItem,
    ImageSlot,
    ImportedItem,
    ItemFilter,
    NoteBody,
    NoteSlot,
    PassSlot,
    QuoteSlot,
    UpdateImage,
    UpdateItem,
    UpdatePass,
    UpdateQuote,
)
from services.tracker.schema.media import MediaSlot, UpdateMedia
from services.tracker.top_creators import CreatorStats

IMPORT_BATCH_SIZE: Final = 1000


class ItemRepository(Repository[TrackedItem, UUID, CreateItem, UpdateItem, ItemFilter]):
    """
    Репозиторий позиций трекера
    """

    table = TrackedItem

    def __init__(self, session: AsyncSession) -> None:
        """
        Привязать репозиторий к сессии и подготовить ссылки на дневник и публикации
        """
        super().__init__(session)
        self._diary = ExternalLinks(
            session, TrackedItem.id_, TrackedItem.diary_entry_id, TrackedItem.updated_at
        )
        self._publications = ExternalLinks(
            session, TrackedItem.id_, TrackedItem.publication_id, TrackedItem.updated_at
        )
        # Прошлые разы хранят свои записи дневника и заготовки: сверка чистит и их
        self._pass_diary = ExternalLinks(session, TrackedPass.id_, TrackedPass.diary_entry_id, None)
        self._pass_publications = ExternalLinks(
            session, TrackedPass.id_, TrackedPass.publication_id, None
        )

    async def lock(self, item_id: UUID) -> TrackedItem | None:
        """
        Прочитать позицию и заблокировать её строку до конца транзакции

        Блокировка не даёт двум одновременным загрузкам одного файла в позицию
        обеим пройти проверку дублей.
        """
        statement = select(self.table).where(self.table.id_ == item_id).with_for_update()
        return await self._session.scalar(statement)

    async def import_many(self, records: Sequence[ImportedItem]) -> int:
        """
        Добавить позиции пачками; позиции с уже известным ключом пропускаются

        Пачки нужны из-за предела PostgreSQL на число параметров одного запроса.
        """
        created = 0
        for batch in batched(records, IMPORT_BATCH_SIZE, strict=False):
            statement = (
                insert(self.table)
                .values([record.model_dump() for record in batch])
                .on_conflict_do_nothing(index_elements=[self.table.import_key])
                .returning(self.table.id_)
            )
            created += len((await self._session.scalars(statement)).all())
        return created

    async def creator_stats(self, kinds: Collection[TitleKind] | None) -> list[CreatorStats]:
        """
        Посчитать оценённые работы каждого автора и их среднюю оценку
        """
        statement = (
            select(self.table.creator, func.count(), func.avg(self.table.rating))
            .where(self.table.creator.is_not(None), self.table.rating.is_not(None))
            .group_by(self.table.creator)
        )
        if kinds:
            statement = statement.where(self.table.kind.in_(kinds))
        return [
            CreatorStats(creator=creator, count=count, average=float(average))
            for creator, count, average in await self._session.execute(statement)
        ]

    async def creators(self, kinds: Collection[TitleKind] | None) -> list[str]:
        """
        Собрать всех авторов: сначала те, у кого больше позиций, затем по алфавиту
        """
        count = func.count()
        statement = (
            select(self.table.creator)
            .where(self.table.creator.is_not(None))
            .group_by(self.table.creator)
            .order_by(count.desc(), func.lower(self.table.creator))
        )
        if kinds:
            statement = statement.where(self.table.kind.in_(kinds))
        return list(await self._session.scalars(statement))

    async def set_diary_entry(self, item_id: UUID, entry_id: UUID | None) -> None:
        """
        Запомнить запись дневника, не трогая время изменения позиции
        """
        await self._diary.set(item_id, entry_id)

    async def diary_entries(self) -> list[UUID]:
        """
        Записи дневника, на которые ссылаются позиции и их прошлые разы
        """
        return await self._diary.linked() + await self._pass_diary.linked()

    async def forget_diary_entries(self, entry_ids: Collection[UUID]) -> int:
        """
        Убрать ссылки позиций и прошлых разов на удалённые записи дневника

        Время изменения позиций не меняется.
        """
        return await self._diary.forget(entry_ids) + await self._pass_diary.forget(entry_ids)

    async def set_publication(self, item_id: UUID, publication_id: UUID | None) -> None:
        """
        Запомнить заготовку поста, не трогая время изменения позиции
        """
        await self._publications.set(item_id, publication_id)

    async def publications(self) -> list[UUID]:
        """
        Заготовки постов, на которые ссылаются позиции и их прошлые разы
        """
        return await self._publications.linked() + await self._pass_publications.linked()

    async def publication_kinds(self) -> dict[UUID, TitleKind]:
        """
        Виды позиций по заготовкам постов о них и об их прошлых разах
        """
        current = select(TrackedItem.publication_id, TrackedItem.kind).where(
            TrackedItem.publication_id.is_not(None)
        )
        past = (
            select(TrackedPass.publication_id, TrackedItem.kind)
            .join(TrackedItem, TrackedItem.id_ == TrackedPass.item_id)
            .where(TrackedPass.publication_id.is_not(None))
        )
        rows = await self._session.execute(current.union_all(past))
        return {publication_id: TitleKind(kind) for publication_id, kind in rows}

    async def forget_publications(self, publication_ids: Collection[UUID]) -> int:
        """
        Убрать ссылки позиций и прошлых разов на удалённые заготовки постов
        """
        forgotten = await self._publications.forget(publication_ids)
        return forgotten + await self._pass_publications.forget(publication_ids)

    @override
    def _apply_filters(
        self, statement: Select[TrackedItem], filters: ItemFilter
    ) -> Select[TrackedItem]:
        """
        Добавить фильтры по UUID, видам, статусам, жанру, автору и тексту
        """
        if filters.ids:
            statement = statement.where(self.table.id_.in_(filters.ids))
        if filters.kind:
            statement = statement.where(self.table.kind.in_(filters.kind))
        if filters.status:
            statement = statement.where(self.table.status.in_(filters.status))
        if filters.genre is not None:
            statement = statement.where(self.table.genres.any(filters.genre))
        if filters.creator is not None:
            statement = statement.where(self.table.creator == filters.creator)
        if filters.search is not None:
            columns = (self.table.title, self.table.creator, self.table.comment)
            statement = statement.where(contains_text(columns, filters.search))
        return statement


class ItemPartMixin(PositionedMixin):
    """
    Порядок элементов внутри позиции трекера
    """

    owner = "item_id"
    owner_key = TrackedItem.id_


class ImageRepository(
    ItemPartMixin, Repository[TrackedImage, UUID, ImageSlot, UpdateImage, BaseModel]
):
    """
    Репозиторий изображений позиций
    """

    table = TrackedImage

    @override
    async def update(self, record_id: UUID, record: UpdateImage) -> TrackedImage | None:
        """
        Изменить подпись; переданная position ставит изображение на это место в позиции
        """
        return await self.update_placed(record_id, record)

    async def ids_for_items(self, item_ids: Sequence[UUID]) -> list[UUID]:
        """
        Идентификаторы изображений позиций: по ним удаляются файлы
        """
        if not item_ids:
            return []
        statement = select(self.table.id_).where(self.table.item_id.in_(item_ids))
        return list(await self._session.scalars(statement))

    async def same_in_item(self, item_id: UUID, sha256: str) -> UUID | None:
        """
        Первое изображение позиции с таким же хешем файла
        """
        statement = (
            select(self.table.id_)
            .where(self.table.item_id == item_id, self.table.sha256 == sha256)
            .order_by(self.table.position, self.table.id_)
            .limit(1)
        )
        return await self._session.scalar(statement)

    async def without_sha256(self) -> list[UUID]:
        """
        Изображения, у которых хеш файла ещё не посчитан
        """
        statement = select(self.table.id_).where(self.table.sha256.is_(None))
        return list(await self._session.scalars(statement))

    async def set_sha256(self, record_id: UUID, sha256: str) -> None:
        """
        Сохранить хеш файла изображения
        """
        await self._session.execute(
            update(self.table).where(self.table.id_ == record_id).values(sha256=sha256)
        )


class MediaRepository(Repository[TrackedMedia, UUID, MediaSlot, UpdateMedia, BaseModel]):
    """
    Репозиторий файлов позиций и очереди их подготовки к просмотру
    """

    table = TrackedMedia

    async def for_items(self, item_ids: Sequence[UUID]) -> list[TrackedMedia]:
        """
        Файлы позиций: по ним удаляются файлы и производные на диске
        """
        if not item_ids:
            return []
        statement = select(self.table).where(self.table.item_id.in_(item_ids))
        return list(await self._session.scalars(statement))

    async def same_in_item(self, item_id: UUID, sha256: str) -> TrackedMedia | None:
        """
        Первый файл позиции с таким же хешем
        """
        statement = (
            select(self.table)
            .where(self.table.item_id == item_id, self.table.sha256 == sha256)
            .order_by(self.table.created_at, self.table.id_)
            .limit(1)
        )
        return await self._session.scalar(statement)

    async def last_episode(self, item_id: UUID, season: int | None) -> EpisodeNumber | None:
        """
        Последняя по порядку пронумерованная серия позиции или указанного сезона
        """
        statement = (
            select(self.table.season, self.table.episode)
            .where(self.table.item_id == item_id, self.table.episode.is_not(None))
            .order_by(self.table.season.desc().nulls_last(), self.table.episode.desc())
            .limit(1)
        )
        if season is not None:
            statement = statement.where(self.table.season == season)
        row = (await self._session.execute(statement)).first()
        return EpisodeNumber(season=row.season, episode=row.episode) if row else None

    async def mark_listened(self, record_id: UUID) -> None:
        """
        Отметить файл последним прослушанным

        Время берётся на момент запроса, а не начала транзакции: из двух отметок подряд
        поздней должна остаться вторая.
        """
        await self._session.execute(
            update(self.table)
            .where(self.table.id_ == record_id)
            .values(listened_at=func.clock_timestamp())
        )

    async def request_preparation(self, record_id: UUID) -> TrackedMedia | None:
        """
        Поставить видео в очередь подготовки; новая ревизия отменяет итог текущей
        """
        statement = (
            update(self.table)
            .where(self.table.id_ == record_id)
            .values(
                playback=PlaybackState.PREPARING,
                playback_error=None,
                revision=self.table.revision + 1,
            )
            .returning(self.table)
            .execution_options(populate_existing=True)
        )
        return (await self._session.scalars(statement)).one_or_none()

    async def next_to_prepare(self) -> TrackedMedia | None:
        """
        Видео, которое дольше всех ждёт подготовки
        """
        statement = (
            select(self.table)
            .where(self.table.playback == PlaybackState.PREPARING)
            .order_by(self.table.updated_at, self.table.id_)
            .limit(1)
        )
        return await self._session.scalar(statement)

    async def finish_preparation(
        self, record_id: UUID, revision: int, playback_file: bool, error: str | None
    ) -> bool:
        """
        Записать итог подготовки, если выбор дорожек с её начала не менялся
        """
        statement = (
            update(self.table)
            .where(self.table.id_ == record_id, self.table.revision == revision)
            .values(
                playback=PlaybackState.FAILED if error else PlaybackState.READY,
                playback_file=playback_file,
                playback_error=error,
            )
            .returning(self.table.id_)
        )
        return (await self._session.scalar(statement)) is not None


class QuoteRepository(
    ItemPartMixin, Repository[TrackedQuote, UUID, QuoteSlot, UpdateQuote, BaseModel]
):
    """
    Репозиторий цитат позиций
    """

    table = TrackedQuote

    @override
    async def update(self, record_id: UUID, record: UpdateQuote) -> TrackedQuote | None:
        """
        Изменить текст или источник; переданная position ставит цитату на это место
        """
        return await self.update_placed(record_id, record)

    def __init__(self, session: AsyncSession) -> None:
        """
        Привязать репозиторий к сессии и подготовить ссылки на дневник
        """
        super().__init__(session)
        self._diary = ExternalLinks(session, TrackedQuote.id_, TrackedQuote.diary_entry_id, None)

    async def set_diary_entry(self, quote_id: UUID, entry_id: UUID | None) -> None:
        """
        Запомнить запись дневника с цитатой
        """
        await self._diary.set(quote_id, entry_id)

    async def diary_entries(self) -> list[UUID]:
        """
        Записи дневника, на которые ссылаются цитаты
        """
        return await self._diary.linked()

    async def forget_diary_entries(self, entry_ids: Collection[UUID]) -> int:
        """
        Убрать ссылки цитат на удалённые записи дневника
        """
        return await self._diary.forget(entry_ids)


class NoteRepository(Repository[TrackedNote, UUID, NoteSlot, NoteBody, BaseModel]):
    """
    Репозиторий заметок к позициям
    """

    table = TrackedNote


class PassRepository(Repository[TrackedPass, UUID, PassSlot, UpdatePass, BaseModel]):
    """
    Репозиторий прошлых прохождений позиций
    """

    table = TrackedPass
