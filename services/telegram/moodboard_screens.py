"""
Мудборды в боте: папки и картинки папки страницами
"""

import io
from collections.abc import Sequence
from typing import Final

from services.telegram.contracts import (
    Messenger,
    Moodboards,
    Photo,
    Reply,
    TelegramRejected,
    Upload,
)
from services.telegram.files import PHOTO_LIMIT, upload_name
from services.telegram.moodboard_views import (
    FOLDER_GONE,
    PAGE_SIZE,
    board_caption,
    folder_size,
    overview_reply,
    page_reply,
)
from services.telegram.sections import SectionKey, require

GIF_TYPE: Final = "image/gif"
BOARD_GONE: Final = "Этого мудборда больше нет"
BOARD_REMOVED: Final = "🗑 Убрано из мудбордов"


class MoodboardScreens:
    """
    Показывает папки кнопками, а картинки папки — альбомами по десять
    """

    def __init__(self, messenger: Messenger, moodboards: Moodboards | None) -> None:
        """
        Запомнить отправку и мудборды
        """
        self._messenger = messenger
        self._moodboards = moodboards

    async def overview(self) -> Reply:
        """
        Папки с числом картинок
        """
        return overview_reply(await self._require().overview())

    async def folder(
        self, token: str, chat_id: int, folder_id: str | None, skip: int
    ) -> str | None:
        """
        Прислать страницу картинок папки; если папки нет — короткий ответ
        """
        moodboards = self._require()
        if (found := folder_size(await moodboards.overview(), folder_id)) is None:
            return FOLDER_GONE
        title, total = found
        boards = await moodboards.boards(folder_id, skip, PAGE_SIZE)
        photos = [
            Photo(*await moodboards.image(board["id_"]), board_caption(board)) for board in boards
        ]
        await self._send(token, chat_id, photos)
        reply = page_reply(folder_id, title, total, skip, len(boards))
        await self._messenger.send(token, chat_id, reply)
        return None

    async def remove(self, board_id: str) -> str:
        """
        Убрать только что добавленный мудборд
        """
        return BOARD_REMOVED if await self._require().delete(board_id) else BOARD_GONE

    async def _send(self, token: str, chat_id: int, photos: Sequence[Photo]) -> None:
        """
        Прислать картинки альбомом, а GIF и то, что Telegram не берёт как фото, — файлами
        """
        album = [
            photo
            for photo in photos
            if len(photo.content) <= PHOTO_LIMIT and photo.content_type != GIF_TYPE
        ]
        files = [photo for photo in photos if photo not in album]
        if album:
            try:
                await self._messenger.send_photos(token, chat_id, album)
            except TelegramRejected:
                # Одна слишком большая или вытянутая картинка отклоняет весь альбом
                files = list(photos)
        for photo in files:
            await self._messenger.send_file(
                token,
                chat_id,
                Upload(
                    io.BytesIO(photo.content),
                    upload_name(photo.content_type),
                    photo.content_type,
                    caption=photo.caption,
                ),
            )

    def _require(self) -> Moodboards:
        """
        Мудборды или понятный отказ, если их адрес не настроен
        """
        return require(self._moodboards, SectionKey.MOODBOARDS)
