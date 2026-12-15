"""
Запись о завершённой позиции в дневнике по просьбе пользователя
"""

import logging
from collections.abc import Callable, Sequence
from datetime import date
from itertools import batched
from pathlib import Path
from typing import Final, Protocol
from uuid import UUID

from services.common.db.transactions import Transactions
from services.tracker.contracts import ItemData, Items
from services.tracker.diary_client import DiaryEntryGoneError
from services.tracker.diary_note import DiaryNote, FinishedItem, NoteImage, diary_note
from services.tracker.enums import TrackStatus
from services.tracker.service import ItemNotFoundError

logger = logging.getLogger(__name__)

# Сколько записей сверяется с дневником за один запрос; совпадает с пределом Diary
DIARY_CHECK_BATCH: Final = 1000


class DiaryEntries(Protocol):
    """
    Записи дневника, нужные доставке
    """

    async def create_entry(self, entry_date: date, title: str, text: str) -> UUID:
        """
        Создаёт запись и возвращает её UUID
        """
        ...

    async def add_photo(
        self, entry_id: UUID, path: Path, content_type: str, caption: str | None
    ) -> None:
        """
        Прикрепляет изображение к записи
        """
        ...

    async def existing_entries(self, entry_ids: Sequence[UUID]) -> set[UUID]:
        """
        Возвращает те из записей, которые ещё есть в дневнике
        """
        ...


class FilePaths(Protocol):
    """
    Пути к файлам изображений
    """

    def path(self, key: str) -> Path:
        """
        Возвращает путь к файлу
        """
        ...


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

    Запись создаётся один раз: её UUID сохраняется до загрузки изображений, поэтому
    повторный вызов только догружает кадры, а одинаковые файлы Diary не дублирует.
    Если запись удалили в дневнике, создаётся новая.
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
        Сохранить движок, фабрику позиций, клиент дневника и хранилище файлов
        """
        self._engine = engine
        self._items_factory = items_factory
        self._diary = diary
        self._files = files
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
        try:
            return await self._deliver(item, item.diary_entry_id)
        except DiaryEntryGoneError:
            logger.warning("Запись дневника о позиции %s удалена, создаю новую", item.id_)
            await self._remember_entry(item.id_, None)
            return await self._deliver(item, None)

    async def forget_deleted(self) -> int:
        """
        Убрать у позиций ссылки на записи, удалённые в дневнике, и вернуть их число
        """
        async with self._engine.transaction() as session:
            linked = await self._items_factory(session).diary_entries()
        existing: set[UUID] = set()
        for batch in batched(linked, DIARY_CHECK_BATCH, strict=False):
            existing |= await self._diary.existing_entries(batch)
        gone = set(linked) - existing
        if not gone:
            return 0
        async with self._engine.transaction() as session:
            return await self._items_factory(session).forget_diary_entries(gone)

    async def _deliver(self, item: ItemData, entry_id: UUID | None) -> UUID:
        """
        Создать запись, если её ещё нет, и прикрепить к ней первые кадры
        """
        note = diary_note(finished_item(item), self._today())
        if entry_id is None:
            entry_id = await self._diary.create_entry(note.entry_date, note.title, note.text)
            await self._remember_entry(item.id_, entry_id)
        await self._attach_images(entry_id, note)
        return entry_id

    async def _attach_images(self, entry_id: UUID, note: DiaryNote) -> None:
        """
        Прикрепить изображения записи; пропавший с диска файл пропускается
        """
        for image in note.images:
            path = self._files.path(str(image.id_))
            if not path.is_file():
                logger.warning("Файл изображения %s отсутствует в хранилище", image.id_)
                continue
            await self._diary.add_photo(entry_id, path, image.content_type, image.caption)

    async def _remember_entry(self, item_id: UUID, entry_id: UUID | None) -> None:
        """
        Сохранить запись дневника позиции в отдельной транзакции
        """
        async with self._engine.transaction() as session:
            await self._items_factory(session).set_diary_entry(item_id, entry_id)
