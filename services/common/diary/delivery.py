"""
Доставка записи в дневник: создание один раз, догрузка изображений и сверка ссылок
"""

import logging
from collections.abc import Awaitable, Callable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date
from itertools import batched
from typing import Final, Protocol
from uuid import UUID

from services.common.diary.client import DiaryEntryGoneError
from services.common.files import StoredContent

logger = logging.getLogger(__name__)

# Сколько записей сверяется с дневником за один запрос; совпадает с пределом Diary
DIARY_CHECK_BATCH: Final = 1000
DIARY_TITLE_LENGTH: Final = 200


@dataclass(frozen=True, slots=True)
class NoteImage:
    """
    Изображение для записи дневника
    """

    id_: UUID
    content_type: str
    caption: str | None


@dataclass(frozen=True, slots=True)
class DiaryNote:
    """
    Запись дневника: дата, заголовок, текст, прикрепляемые изображения и тип записи

    Без типа запись обычная. Заголовок записи с типом собирает Diary по шаблону типа,
    поэтому у неё title может быть None.
    """

    entry_date: date
    title: str | None
    text: str
    images: Sequence[NoteImage]
    template_id: UUID | None = None
    values: Mapping[str, str] = field(default_factory=dict)


class DiaryEntries(Protocol):
    """
    Записи дневника, нужные доставке
    """

    async def create_entry(
        self,
        entry_date: date,
        title: str | None,
        text: str,
        template_id: UUID | None = None,
        values: Mapping[str, str] | None = None,
    ) -> UUID:
        """
        Создаёт запись, обычную или по типу записи, и возвращает её UUID
        """
        ...

    async def add_photo_content(
        self,
        entry_id: UUID,
        file_name: str,
        content: bytes,
        content_type: str,
        caption: str | None,
    ) -> None:
        """
        Прикрепляет изображение из памяти к записи
        """
        ...

    async def existing_entries(self, entry_ids: Sequence[UUID]) -> set[UUID]:
        """
        Возвращает те из записей, которые ещё есть в дневнике
        """
        ...


class FileContents(Protocol):
    """
    Сохранённые файлы изображений
    """

    async def content(self, key: str, content_type: str) -> StoredContent | None:
        """
        Возвращает файл с типом или None, если файла нет на диске
        """
        ...


type RememberEntry = Callable[[UUID | None], Awaitable[None]]


def diary_title(title: str) -> str:
    """
    Обрезать заголовок до длины заголовка дневника
    """
    return title if len(title) <= DIARY_TITLE_LENGTH else f"{title[: DIARY_TITLE_LENGTH - 1]}…"


class DiaryDelivery:
    """
    Пишет запись в дневник так, чтобы повторный вызов её не дублировал

    UUID записи запоминается до загрузки изображений, поэтому повтор только догружает
    кадры, а одинаковые файлы Diary не дублирует. Если запись удалили в дневнике,
    создаётся новая: об удалении скажет загрузка кадра, а у записи без кадров
    его проверяет отдельный запрос.
    """

    def __init__(self, diary: DiaryEntries, files: FileContents) -> None:
        """
        Сохранить клиент дневника и хранилище файлов изображений
        """
        self._diary = diary
        self._files = files

    async def deliver(
        self, note: DiaryNote, entry_id: UUID | None, remember: RememberEntry
    ) -> UUID:
        """
        Создать или дополнить запись и вернуть её UUID

        Недоступность Diary передаётся вызывающему как DiaryUnavailableError.
        """
        try:
            return await self._deliver(note, entry_id, remember)
        except DiaryEntryGoneError:
            logger.warning("Запись дневника %s удалена, создаю новую", entry_id)
            await remember(None)
            return await self._deliver(note, None, remember)

    async def gone(self, linked: Sequence[UUID]) -> set[UUID]:
        """
        Вернуть записи из переданных, которых в дневнике уже нет
        """
        existing: set[UUID] = set()
        for batch in batched(linked, DIARY_CHECK_BATCH, strict=False):
            existing |= await self._diary.existing_entries(batch)
        return set(linked) - existing

    async def _deliver(
        self, note: DiaryNote, entry_id: UUID | None, remember: RememberEntry
    ) -> UUID:
        """
        Создать запись, если её ещё нет, и прикрепить к ней изображения
        """
        if entry_id is None:
            entry_id = await self._diary.create_entry(
                note.entry_date, note.title, note.text, note.template_id, note.values
            )
            await remember(entry_id)
        elif not note.images:
            await self._ensure_exists(entry_id)
        await self._attach_images(entry_id, note)
        return entry_id

    async def _ensure_exists(self, entry_id: UUID) -> None:
        """
        Сообщить DiaryEntryGoneError, если записи уже нет в дневнике
        """
        if entry_id not in await self._diary.existing_entries([entry_id]):
            raise DiaryEntryGoneError(entry_id)

    async def _attach_images(self, entry_id: UUID, note: DiaryNote) -> None:
        """
        Прикрепить изображения записи; пропавший с диска файл пропускается
        """
        for image in note.images:
            content = await self._files.content(str(image.id_), image.content_type)
            if content is None:
                logger.warning("Файл изображения %s отсутствует в хранилище", image.id_)
                continue
            await self._diary.add_photo_content(
                entry_id, content.path.name, await content.read(), image.content_type, image.caption
            )
