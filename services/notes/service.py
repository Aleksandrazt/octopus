"""
Сценарии записей, их шагов и папок
"""

from collections.abc import Callable
from dataclasses import dataclass
from typing import override
from uuid import UUID

from services.common.crud import CrudService
from services.common.db.transactions import Transactions
from services.common.db.unit_of_work import UnitOfWork
from services.notes.contracts import FolderData, Folders, NoteData, Notes, Steps
from services.notes.enums import NoteKind
from services.notes.goal_policy import with_goal_fields
from services.notes.heading import heading
from services.notes.schema.folder import CreateFolder, FolderFilter, UpdateFolder
from services.notes.schema.note import CreateNote, CreateStep, NoteFilter, UpdateNote, UpdateStep


@dataclass(frozen=True, slots=True)
class PickedNote:
    """
    Запись, отмеченная для плана дня; title — заголовок или первая строка текста
    """

    id_: UUID
    kind: NoteKind
    title: str


@dataclass(frozen=True, slots=True)
class PickedStep:
    """
    Несделанный шаг, отмеченный для плана дня, и название его записи
    """

    id_: UUID
    note_id: UUID
    text: str
    note_title: str


@dataclass(frozen=True, slots=True)
class PlanPicks:
    """
    Всё, что отмечено для плана дня: записи и несделанные шаги
    """

    notes: list[PickedNote]
    steps: list[PickedStep]


class NoteService[Session](
    CrudService[Session, NoteData, CreateNote, UpdateNote, NoteFilter, Notes]
):
    """
    Управление записями с согласованием полей плана при смене вида
    """

    @override
    async def update(self, record_id: UUID, record: UpdateNote) -> bool:
        """
        Обновить запись; поля плана согласуются с прежним и новым видом записи
        """
        async with self._repository() as repository:
            current = await repository.get(record_id)
            if current is None:
                return False
            prepared = with_goal_fields(record, current.kind)
            return await repository.update(record_id, prepared) is not None

    async def day_plan(self) -> PlanPicks:
        """
        Вернуть записи и несделанные шаги, отмеченные для плана дня
        """
        async with self._repository() as repository:
            notes = await repository.flagged()
            steps = await repository.flagged_steps()
        return PlanPicks(
            notes=[
                PickedNote(note_id, kind, heading(title, body))
                for note_id, kind, title, body in notes
            ],
            steps=[
                PickedStep(step_id, note_id, text, heading(title, body))
                for step_id, note_id, text, title, body in steps
            ],
        )

    async def inbox_count(self) -> int:
        """
        Вернуть число записей без архива во «Входящих»
        """
        async with self._repository() as repository:
            return await repository.inbox_count()

    async def tags(self) -> list[tuple[str, int]]:
        """
        Вернуть теги записей без архива с числом записей
        """
        async with self._repository() as repository:
            return list(await repository.tags())


class StepService[Session]:
    """
    Управление шагами записи: добавление в конец, правка, перестановка и удаление
    """

    def __init__(
        self, engine: Transactions[Session], repository_factory: Callable[[Session], Steps]
    ) -> None:
        """
        Сохранить движок и фабрику репозиториев шагов
        """
        self._steps = UnitOfWork(engine, repository_factory)

    async def add(self, note_id: UUID, record: CreateStep) -> UUID | None:
        """
        Добавить шаг и вернуть его UUID; без записи вернуть None
        """
        async with self._steps() as steps:
            step = await steps.add(note_id, record)
            return None if step is None else step.id_

    async def update(self, step_id: UUID, record: UpdateStep) -> bool:
        """
        Изменить шаг и сообщить, существовал ли он
        """
        async with self._steps() as steps:
            return await steps.update(step_id, record) is not None

    async def delete(self, step_id: UUID) -> bool:
        """
        Удалить шаг и сообщить, существовал ли он
        """
        async with self._steps() as steps:
            return await steps.delete(step_id)


class FolderService[Session](
    CrudService[Session, FolderData, CreateFolder, UpdateFolder, FolderFilter, Folders]
):
    """
    Управление папками; записи удалённой папки переходят во «Входящие»
    """

    async def usage(self) -> list[tuple[UUID, str, int]]:
        """
        Вернуть папки по алфавиту с числом записей без архива
        """
        async with self._repository() as repository:
            return list(await repository.usage())

    async def delete(self, record_id: UUID) -> bool:
        """
        Удалить папку и сообщить, существовала ли она
        """
        return await self.delete_many([record_id]) > 0
