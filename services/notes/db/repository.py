"""
Операции с записями, шагами и папками в PostgreSQL
"""

from collections.abc import Collection
from typing import Final, override
from uuid import UUID

from pydantic import BaseModel
from sqlalchemy import ColumnElement, Select, exists, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from services.common.db.links import ExternalLinks
from services.common.db.repository import Repository
from services.common.db.search import contains_text
from services.notes.enums import GoalStatus, NoteKind
from services.notes.models.note import SEARCH_CONFIG, Folder, Note, Step
from services.notes.schema.folder import CreateFolder, FolderFilter, UpdateFolder
from services.notes.schema.note import CreateNote, CreateStep, NoteFilter, UpdateNote, UpdateStep

POSITION: Final = "position"
# Сколько отмеченных записей и шагов отдавать плану дня за раз
DAY_PLAN_LIMIT: Final = 100


def open_for_day_plan() -> ColumnElement[bool]:
    """
    Запись можно предложить в план дня: она не в архиве и не завершённая цель
    """
    return Note.archived.is_(False) & or_(
        Note.goal_status.is_(None), Note.goal_status != GoalStatus.DONE
    )


def matches_search(text: str) -> ColumnElement[bool]:
    """
    Условие поиска: слова в любой форме по полнотекстовому индексу, подстрока
    в заголовке или тексте (например, начало слова) или подстрока в шагах
    """
    in_steps = exists().where(Step.note_id == Note.id_, contains_text((Step.text,), text))
    return or_(
        Note.search_vector.op("@@")(func.websearch_to_tsquery(SEARCH_CONFIG, text)),
        contains_text((Note.title, Note.body), text),
        in_steps,
    )


class NoteRepository(Repository[Note, UUID, CreateNote, UpdateNote, NoteFilter]):
    """
    Репозиторий записей
    """

    table = Note

    def __init__(self, session: AsyncSession) -> None:
        """
        Привязать репозиторий к сессии и ссылкам на заготовки постов
        """
        super().__init__(session)
        self._publications = ExternalLinks(session, Note.id_, Note.publication_id, Note.updated_at)

    async def set_publication(self, note_id: UUID, publication_id: UUID | None) -> None:
        """
        Запомнить или убрать заготовку поста записи
        """
        await self._publications.set(note_id, publication_id)

    async def publications(self) -> list[UUID]:
        """
        Заготовки, на которые ссылаются записи
        """
        return await self._publications.linked()

    async def forget_publications(self, publication_ids: Collection[UUID]) -> int:
        """
        Убрать ссылки на заготовки и вернуть число изменённых записей
        """
        return await self._publications.forget(publication_ids)

    @override
    async def create(self, record: CreateNote) -> Note:
        """
        Создать запись вместе с шагами в порядке их передачи
        """
        values = record.model_dump(exclude={"steps"})
        steps = [Step(text=text, position=index) for index, text in enumerate(record.steps)]
        entity = self.table(**values, steps=steps)
        self._session.add(entity)
        await self._session.flush()
        return entity

    async def tags(self) -> list[tuple[str, int]]:
        """
        Посчитать записи без архива с каждым тегом: частые теги первыми
        """
        tags = (
            select(func.unnest(self.table.tags).label("tag"))
            .where(self.table.archived.is_(False))
            .subquery()
        )
        count = func.count().label("count")
        statement = (
            select(tags.c.tag, count).group_by(tags.c.tag).order_by(count.desc(), tags.c.tag)
        )
        return [(name, total) for name, total in await self._session.execute(statement)]

    async def inbox_count(self) -> int:
        """
        Посчитать записи без архива, которые не лежат ни в одной папке
        """
        table = self.table
        statement = select(func.count()).where(table.folder_id.is_(None), table.archived.is_(False))
        return await self._session.scalar(statement) or 0

    async def flagged(self) -> list[tuple[UUID, NoteKind, str | None, str]]:
        """
        Записи с отметкой «в план дня»: закреплённые, затем недавно изменённые
        """
        table = self.table
        statement = (
            select(table.id_, table.kind, table.title, table.body)
            .where(table.day_plan.is_(True), open_for_day_plan())
            .order_by(table.pinned.desc(), table.updated_at.desc(), table.id_)
            .limit(DAY_PLAN_LIMIT)
        )
        return [tuple(row) for row in await self._session.execute(statement)]

    async def flagged_steps(self) -> list[tuple[UUID, UUID, str, str | None, str]]:
        """
        Несделанные шаги с отметкой «в план дня» и заголовок с текстом их записи

        Шаги идут по записям, недавно изменённые записи первыми, внутри записи по порядку.
        """
        statement = (
            select(Step.id_, Step.note_id, Step.text, Note.title, Note.body)
            .join(Note, Note.id_ == Step.note_id)
            .where(Step.day_plan.is_(True), Step.done.is_(False), open_for_day_plan())
            .order_by(Note.updated_at.desc(), Note.id_, Step.position, Step.created_at)
            .limit(DAY_PLAN_LIMIT)
        )
        return [tuple(row) for row in await self._session.execute(statement)]

    @override
    def _apply_filters(self, statement: Select[Note], filters: NoteFilter) -> Select[Note]:
        """
        Добавить фильтры по виду, месту, тегу, отметкам, полям плана и тексту
        """
        table = self.table
        statement = statement.where(table.archived.is_(filters.archived))
        if filters.kind:
            statement = statement.where(table.kind.in_(filters.kind))
        if filters.folder_id is not None:
            statement = statement.where(table.folder_id == filters.folder_id)
        if filters.inbox:
            statement = statement.where(table.folder_id.is_(None))
        if filters.tag is not None:
            statement = statement.where(table.tags.contains([filters.tag]))
        if filters.pinned is not None:
            statement = statement.where(table.pinned.is_(filters.pinned))
        if filters.day_plan is not None:
            statement = statement.where(table.day_plan.is_(filters.day_plan))
        if filters.goal_status:
            statement = statement.where(table.goal_status.in_(filters.goal_status))
        if filters.horizon:
            statement = statement.where(table.horizon.in_(filters.horizon))
        if filters.search is not None:
            statement = statement.where(matches_search(filters.search))
        return statement


class StepRepository(Repository[Step, UUID, CreateStep, UpdateStep, BaseModel]):
    """
    Репозиторий шагов записи; порядок шагов — сплошная нумерация с нуля
    """

    table = Step

    async def add(self, note_id: UUID, record: CreateStep) -> Step | None:
        """
        Добавить шаг после последнего; без записи вернуть None

        Строка записи блокируется, чтобы два одновременных добавления не получили
        одну позицию.
        """
        if not await self._lock_note(note_id):
            return None
        last = await self._session.scalar(
            select(func.max(self.table.position)).where(self.table.note_id == note_id)
        )
        entity = self.table(
            **record.model_dump(), note_id=note_id, position=0 if last is None else last + 1
        )
        self._session.add(entity)
        await self._session.flush()
        return entity

    @override
    async def update(self, record_id: UUID, record: UpdateStep) -> Step | None:
        """
        Изменить поля шага; переданная position ставит шаг на это место
        """
        entity = await self._session.get(self.table, record_id, with_for_update=True)
        if entity is None:
            return None
        values = record.model_dump(exclude_unset=True)
        index = values.pop(POSITION, None)
        for name, value in values.items():
            setattr(entity, name, value)
        if index is not None:
            await self._place(entity, index)
        await self._session.flush()
        return entity

    async def delete(self, record_id: UUID) -> bool:
        """
        Удалить шаг; номера остальных шагов сохраняют порядок, пропуск не мешает
        """
        return await self.delete_many([record_id]) > 0

    async def _lock_note(self, note_id: UUID) -> bool:
        """
        Заблокировать строку записи до конца транзакции и сообщить, есть ли запись
        """
        statement = select(Note.id_).where(Note.id_ == note_id).with_for_update()
        return await self._session.scalar(statement) is not None

    async def _place(self, entity: Step, index: int) -> None:
        """
        Вставить шаг среди соседей на index или в конец и пронумеровать их подряд
        """
        await self._lock_note(entity.note_id)
        statement = (
            select(self.table)
            .where(self.table.note_id == entity.note_id, self._primary_key != entity.id_)
            .order_by(self.table.position, self.table.created_at)
            .with_for_update()
        )
        siblings = list(await self._session.scalars(statement))
        siblings.insert(min(index, len(siblings)), entity)
        for position, sibling in enumerate(siblings):
            if sibling.position != position:
                sibling.position = position


class FolderRepository(Repository[Folder, UUID, CreateFolder, UpdateFolder, FolderFilter]):
    """
    Репозиторий папок
    """

    table = Folder

    async def usage(self) -> list[tuple[UUID, str, int]]:
        """
        Папки по алфавиту без учёта регистра с числом записей без архива
        """
        count = func.count(Note.id_).filter(Note.archived.is_(False))
        statement = (
            select(self.table.id_, self.table.name, count)
            .outerjoin(Note, Note.folder_id == self.table.id_)
            .group_by(self.table.id_)
            .order_by(func.lower(self.table.name), self.table.id_)
        )
        return [
            (folder_id, name, total)
            for folder_id, name, total in await self._session.execute(statement)
        ]
