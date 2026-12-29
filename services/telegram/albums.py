"""
Фото и видео из Telegram: присланный файл и альбомы, которые Telegram присылает
по одному сообщению на файл
"""

from dataclasses import dataclass
from enum import StrEnum
from typing import Final

from services.telegram.files import DOWNLOAD_LIMIT

PHOTO_MARK: Final = "p:"
VIDEO_MARK: Final = "v:"
# Сколько последних альбомов помнить: файлы альбома приходят подряд за секунды
ALBUMS_KEPT: Final = 20


@dataclass(frozen=True, slots=True)
class MediaInput:
    """
    Присланное фото или видео: id файла, подпись, размер и альбом, если он есть
    """

    file_id: str
    video: bool = False
    caption: str | None = None
    size: int | None = None
    group: str | None = None

    def too_big(self) -> bool:
        """
        Больше ли файл, чем Bot API разрешает скачать боту
        """
        return self.size is not None and self.size > DOWNLOAD_LIMIT

    def packed(self) -> str:
        """
        Файл одной строкой для хранения в ожидании: вид и id
        """
        return f"{VIDEO_MARK if self.video else PHOTO_MARK}{self.file_id}"

    @classmethod
    def unpack(cls, packed: str) -> "MediaInput":
        """
        Файл из строки ожидания
        """
        return cls(
            packed.removeprefix(VIDEO_MARK).removeprefix(PHOTO_MARK), packed.startswith(VIDEO_MARK)
        )


class SinkKind(StrEnum):
    """
    Куда уходят остальные файлы альбома после первого
    """

    # Запись дневника, созданная первым файлом
    DIARY = "diary"
    # Кадры позиции трекера
    FRAME = "frame"
    # Фото записи раздела с фотографиями, созданной первым файлом
    PHOTOS = "photos"
    # Картинки публикации
    ILLUSTRATION = "illustration"
    # Мудборды одной папки: каждое фото альбома — отдельный мудборд
    MOODBOARD = "moodboard"
    # Файлы без цели ждут, пока пользователь выберет, куда их положить
    STASH = "stash"
    # Бот ждал текст: остальные файлы молча пропускаются
    SKIP = "skip"


@dataclass(frozen=True, slots=True)
class AlbumSink:
    """
    Цель альбома: вид, запись или папка, куда добавляются файлы, код раздела с фотографиями
    и название для файлов без своей подписи
    """

    kind: SinkKind
    record_id: str = ""
    section: str = ""
    title: str = ""


class Albums:
    """
    Помнит цели последних альбомов, чтобы весь альбом лёг в одно место
    """

    def __init__(self, keep: int = ALBUMS_KEPT) -> None:
        """
        Начать с пустой памяти и ограничить её размер
        """
        self._keep = keep
        self._sinks: dict[tuple[int, str], AlbumSink] = {}

    def sink(self, chat_id: int, media: MediaInput) -> AlbumSink | None:
        """
        Цель альбома файла; у одиночного файла её нет
        """
        return self._sinks.get((chat_id, media.group)) if media.group else None

    def remember(self, chat_id: int, media: MediaInput, sink: AlbumSink) -> None:
        """
        Запомнить цель альбома файла; самые старые альбомы забываются
        """
        if media.group is None:
            return
        self._sinks.pop((chat_id, media.group), None)
        self._sinks[(chat_id, media.group)] = sink
        while len(self._sinks) > self._keep:
            self._sinks.pop(next(iter(self._sinks)))

    def forget(self, chat_id: int, group: str) -> None:
        """
        Забыть альбом
        """
        self._sinks.pop((chat_id, group), None)
