"""
Контракты хранения, нужные сценариям Notes
"""

from collections.abc import Collection, Sequence
from datetime import date, datetime
from typing import Protocol
from uuid import UUID

from services.common.crud import CrudStore
from services.notes.enums import GoalStatus, Horizon, NoteKind
from services.notes.schema.folder import CreateFolder, FolderFilter, UpdateFolder
from services.notes.schema.note import CreateNote, CreateStep, NoteFilter, UpdateNote, UpdateStep


class StepData(Protocol):
    """
    Поля шага независимо от способа хранения
    """

    id_: UUID
    note_id: UUID
    text: str
    done: bool
    day_plan: bool
    position: int


class NoteData(Protocol):
    """
    Поля записи независимо от способа хранения
    """

    id_: UUID
    kind: NoteKind
    title: str | None
    body: str
    folder_id: UUID | None
    tags: list[str]
    pinned: bool
    archived: bool
    day_plan: bool
    goal_status: GoalStatus | None
    horizon: Horizon | None
    target_date: date | None
    publication_id: UUID | None
    steps: Sequence[StepData]
    created_at: datetime
    updated_at: datetime


class FolderData(Protocol):
    """
    Поля папки независимо от способа хранения
    """

    id_: UUID
    name: str


class Notes(CrudStore[NoteData, CreateNote, UpdateNote, NoteFilter], Protocol):
    """
    Операции хранения записей
    """

    async def tags(self) -> Sequence[tuple[str, int]]:
        """
        Возвращает теги записей без архива и число записей с каждым
        """
        ...

    async def inbox_count(self) -> int:
        """
        Возвращает число записей без архива и без папки
        """
        ...

    async def set_publication(self, note_id: UUID, publication_id: UUID | None) -> None:
        """
        Запоминает или убирает заготовку поста записи, не меняя время изменения
        """
        ...

    async def publications(self) -> Sequence[UUID]:
        """
        Возвращает заготовки, на которые ссылаются записи
        """
        ...

    async def forget_publications(self, publication_ids: Collection[UUID]) -> int:
        """
        Убирает ссылки на заготовки и возвращает число изменённых записей
        """
        ...

    async def flagged(self) -> Sequence[tuple[UUID, NoteKind, str | None, str]]:
        """
        Возвращает id, вид, заголовок и текст записей, отмеченных для плана дня
        """
        ...

    async def flagged_steps(self) -> Sequence[tuple[UUID, UUID, str, str | None, str]]:
        """
        Возвращает id, запись, текст шага, заголовок и текст записи для отмеченных шагов
        """
        ...


class Steps(Protocol):
    """
    Операции хранения шагов записи
    """

    async def add(self, note_id: UUID, record: CreateStep) -> StepData | None:
        """
        Добавляет шаг в конец записи; без записи возвращает None
        """
        ...

    async def update(self, step_id: UUID, record: UpdateStep) -> StepData | None:
        """
        Изменяет шаг и при необходимости переставляет его
        """
        ...

    async def delete(self, step_id: UUID) -> bool:
        """
        Удаляет шаг и сообщает, был ли он
        """
        ...


class Folders(CrudStore[FolderData, CreateFolder, UpdateFolder, FolderFilter], Protocol):
    """
    Операции хранения папок
    """

    async def usage(self) -> Sequence[tuple[UUID, str, int]]:
        """
        Возвращает папки по алфавиту с числом записей без архива
        """
        ...
