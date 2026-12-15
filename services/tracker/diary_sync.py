"""
Запись о завершённой позиции в дневнике по просьбе пользователя
"""

from collections.abc import Callable
from datetime import date
from uuid import UUID

from services.common.db.transactions import Transactions
from services.common.diary.delivery import DiaryDelivery, DiaryEntries, FilePaths, NoteImage
from services.tracker.contracts import ItemData, Items
from services.tracker.diary_note import FinishedItem, diary_note
from services.tracker.enums import TrackStatus
from services.tracker.service import ItemNotFoundError


def finished_item(item: ItemData) -> FinishedItem:
    """
    Выделить из позиции поля для записи дневника
    """
    return FinishedItem(
        kind=item.kind,
        title=item.title,
        rating=item.rating,
        creator=item.creator,
        year=item.year,
        genres=list(item.genres),
        platform=item.platform,
        comment=item.comment,
        finished_at=item.finished_at,
        images=[NoteImage(image.id_, image.content_type, image.caption) for image in item.images],
    )


class ItemNotCompletedError(ValueError):
    """
    О позиции можно написать в дневник только после отметки «завершено»
    """


class DiaryWriter[Session]:
    """
    Пишет в дневник о завершённой позиции, когда пользователь об этом просит

    Повторный вызов не дублирует запись: см. DiaryDelivery.
    """

    def __init__(
        self,
        engine: Transactions[Session],
        items_factory: Callable[[Session], Items],
        diary: DiaryEntries,
        files: FilePaths,
        today: Callable[[], date] = date.today,
    ) -> None:
        """
        Сохранить движок, фабрику позиций и доставку записей в дневник
        """
        self._engine = engine
        self._items_factory = items_factory
        self._delivery = DiaryDelivery(diary, files)
        self._today = today

    async def write(self, item_id: UUID) -> UUID:
        """
        Создать или дополнить запись дневника о позиции и вернуть её UUID

        Недоступность Diary передаётся вызывающему как DiaryUnavailableError.
        """
        async with self._engine.transaction() as session:
            item = await self._items_factory(session).get(item_id)
        if item is None:
            raise ItemNotFoundError(item_id)
        if item.status != TrackStatus.COMPLETED:
            raise ItemNotCompletedError(item_id)

        async def remember(entry_id: UUID | None) -> None:
            """
            Сохранить запись дневника позиции в отдельной транзакции
            """
            async with self._engine.transaction() as session:
                await self._items_factory(session).set_diary_entry(item_id, entry_id)

        note = diary_note(finished_item(item), self._today())
        return await self._delivery.deliver(note, item.diary_entry_id, remember)

    async def forget_deleted(self) -> int:
        """
        Убрать у позиций ссылки на записи, удалённые в дневнике, и вернуть их число
        """
        async with self._engine.transaction() as session:
            linked = await self._items_factory(session).diary_entries()
        gone = await self._delivery.gone(linked)
        if not gone:
            return 0
        async with self._engine.transaction() as session:
            return await self._items_factory(session).forget_diary_entries(gone)
