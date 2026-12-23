"""
Заметки к позициям трекера
"""

from collections.abc import Callable
from uuid import UUID

from services.common.db.transactions import Transactions
from services.common.db.unit_of_work import UnitOfWork
from services.tracker.contracts import Items, Notes, NoteStores
from services.tracker.schema.item import NoteBody, NoteSlot
from services.tracker.service import ItemNotFoundError


class NoteService[Session]:
    """
    Добавляет, меняет и удаляет заметки к позициям
    """

    def __init__(
        self,
        engine: Transactions[Session],
        items_factory: Callable[[Session], Items],
        notes_factory: Callable[[Session], Notes],
    ) -> None:
        """
        Сохранить движок и фабрики хранилищ позиций и заметок
        """
        self._stores = UnitOfWork(
            engine, lambda session: NoteStores(items_factory(session), notes_factory(session))
        )

    async def add(self, item_id: UUID, record: NoteBody) -> UUID:
        """
        Добавить заметку к позиции

        Позиция блокируется, чтобы её не удалили до сохранения заметки.
        """
        async with self._stores() as stores:
            if await stores.items.lock(item_id) is None:
                raise ItemNotFoundError(item_id)
            note = await stores.notes.create(NoteSlot(text=record.text, item_id=item_id))
            return note.id_

    async def update(self, note_id: UUID, record: NoteBody) -> bool:
        """
        Изменить текст заметки
        """
        async with self._stores() as stores:
            return await stores.notes.update(note_id, record) is not None

    async def delete(self, note_id: UUID) -> bool:
        """
        Удалить заметку
        """
        async with self._stores() as stores:
            return bool(await stores.notes.delete_many([note_id]))
