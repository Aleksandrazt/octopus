"""
Фото из Telegram в мудборды: каждое фото альбома — отдельный мудборд одной папки
"""

from collections.abc import Sequence
from typing import Final

from services.telegram.albums import AlbumSink, MediaInput, SinkKind
from services.telegram.contracts import AddedMoodboard, Messenger, Moodboards, Reply
from services.telegram.moodboard_views import (
    FOLDER_GONE,
    UNFILED,
    UNTITLED,
    added_reply,
    board_text,
    choice_reply,
    folder_size,
    known_text,
    skipped_videos,
)
from services.telegram.section_views import prompt_reply
from services.telegram.sections import SectionKey, require
from services.telegram.text import bold

MOODBOARDS_NO_VIDEO: Final = "В мудборды кладутся только фото. Пришли фото или нажми «✖️ Отмена»"


class MoodboardInputs:
    """
    Скачивает присланные фото и кладёт их в папку мудбордов

    Повтор безопасен: одинаковую картинку сервис второй раз не сохраняет.
    """

    def __init__(self, messenger: Messenger, moodboards: Moodboards | None) -> None:
        """
        Запомнить отправку и мудборды
        """
        self._messenger = messenger
        self._moodboards = moodboards

    @property
    def connected(self) -> bool:
        """
        Подключены ли мудборды
        """
        return self._moodboards is not None

    async def prompt(self, folder_id: str | None) -> Reply | None:
        """
        Просьба прислать фото в папку; None, если папки нет
        """
        if (title := await self._folder_title(folder_id)) is None:
            return None
        return prompt_reply(
            f"Мудборд, {bold(title)}: пришли фото или альбом. Первая строка подписи станет"
            " названием, остальное — заметками."
        )

    async def choice(self) -> Reply | None:
        """
        Выбор папки для присланных фото; None, если папок нет и выбирать не из чего
        """
        folders = (await self._require().overview())["folders"]
        return choice_reply(folders) if folders else None

    async def save(
        self, token: str, files: Sequence[MediaInput], caption: str | None, folder_id: str | None
    ) -> tuple[Reply, AlbumSink | None]:
        """
        Положить фото в папку; вместе с итогом вернуть цель для остальных фото альбома

        Без папки в ответе снова выбор папки, а цели нет: фото ещё ждут.
        """
        folder = await self._folder_title(folder_id)
        if folder is None:
            return await self._ask_again(), None
        title, notes = board_text(caption, UNTITLED if folder_id is None else folder)
        added: list[str] = []
        known = 0
        for media in files:
            board = await self._add(token, media, title, notes, folder_id)
            if board is None:
                return await self._ask_again(), None
            if board.duplicate:
                known += 1
            else:
                added.append(board.board_id)
        # У альбома остальные фото лягут следом: убрать одно первое было бы обманом
        single = len(files) == 1 and files[0].group is None
        reply = added_reply(folder_id, folder, title, added, known, single)
        return reply, AlbumSink(SinkKind.MOODBOARD, folder_id or "", title=title)

    async def more(self, token: str, sink: AlbumSink, media: MediaInput) -> Reply | None:
        """
        Положить следующее фото альбома в ту же папку; о видео и повторе картинки сказать
        """
        if media.video:
            return Reply(skipped_videos(1))
        title, notes = board_text(media.caption, sink.title)
        added = await self._add(token, media, title, notes, sink.record_id or None)
        if added is None:
            return Reply(FOLDER_GONE)
        return Reply(known_text(1)) if added.duplicate else None

    async def _add(
        self, token: str, media: MediaInput, title: str, notes: str, folder_id: str | None
    ) -> AddedMoodboard | None:
        """
        Скачать фото из Telegram и сохранить мудбордом; None, если папки нет
        """
        content, content_type = await self._messenger.download(token, media.file_id)
        return await self._require().add(title, notes, folder_id, content, content_type)

    async def _folder_title(self, folder_id: str | None) -> str | None:
        """
        Название папки или None, если её нет
        """
        if folder_id is None:
            self._require()
            return UNFILED
        found = folder_size(await self._require().overview(), folder_id)
        return found and found[0]

    async def _ask_again(self) -> Reply:
        """
        Папка исчезла: снова предложить выбор
        """
        return choice_reply((await self._require().overview())["folders"], FOLDER_GONE)

    def _require(self) -> Moodboards:
        """
        Мудборды или понятный отказ, если их адрес не настроен
        """
        return require(self._moodboards, SectionKey.MOODBOARDS)
