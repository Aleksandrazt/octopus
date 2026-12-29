"""
Контракты файлов позиций: видео с дорожками и субтитрами, аудио, книги и документы
"""

from datetime import datetime
from typing import Annotated, Final
from uuid import UUID

from pydantic import (
    MISSING,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    computed_field,
)

from services.common.schemas.schema import BaseObject
from services.tracker.enums import MediaKind, PlaybackState

# Кодеки субтитров, которые ffmpeg переводит в WebVTT; картинки (PGS, VobSub) браузер не покажет
TEXT_SUBTITLE_CODECS: Final = frozenset(
    {"subrip", "srt", "ass", "ssa", "webvtt", "mov_text", "text", "microdvd"}
)
FILE_NAME_LENGTH: Final = 255

MediaTitle = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
MAX_NUMBER: Final = 100_000
Number = Annotated[int, Field(ge=0, le=MAX_NUMBER)]


def media_url(media_id: UUID, tail: str) -> str:
    """
    Путь к содержимому файла позиции
    """
    return f"/tracker/media/{media_id}/{tail}"


class AudioTrack(BaseModel):
    """
    Звуковая дорожка видео; index — номер потока в файле
    """

    index: int
    codec: str | None = None
    language: str | None = None
    title: str | None = None
    channels: int | None = None
    default: bool = False


class SubtitleTrack(BaseModel):
    """
    Дорожка субтитров видео; index — номер потока в файле
    """

    index: int
    codec: str | None = None
    language: str | None = None
    title: str | None = None
    default: bool = False
    forced: bool = False

    @computed_field
    @property
    def text(self) -> bool:
        """
        Текстовые субтитры: только их браузер покажет после перевода в WebVTT
        """
        return self.codec in TEXT_SUBTITLE_CODECS


class VideoStream(BaseModel):
    """
    Основной видеопоток файла
    """

    index: int
    codec: str | None = None


class AudioTags(BaseModel):
    """
    Теги аудиофайла, по которым узнаётся глава: название, номер дорожки и диска
    """

    title: str | None = None
    track: int | None = None
    disc: int | None = None


class ProbedVideo(BaseModel):
    """
    Что ffprobe нашёл в видео или аудио: длительность, видеопоток, звук, субтитры и теги
    """

    duration: float | None = None
    video: VideoStream | None = None
    audio: list[AudioTrack] = Field(default_factory=list)
    subtitles: list[SubtitleTrack] = Field(default_factory=list)
    tags: AudioTags = Field(default_factory=AudioTags)

    def default_audio(self) -> int | None:
        """
        Дорожка, которую файл помечает основной, иначе первая
        """
        marked = next((track for track in self.audio if track.default), None)
        first = marked or next(iter(self.audio), None)
        return first.index if first else None

    def default_subtitle(self) -> int | None:
        """
        Текстовые субтитры, которые файл помечает включёнными по умолчанию
        """
        marked = (track for track in self.subtitles if track.text and track.default)
        return next((track.index for track in marked), None)


class MediaSlot(BaseModel):
    """
    Метаданные нового файла позиции для сохранения в базе
    """

    id_: UUID
    item_id: UUID
    kind: MediaKind
    content_type: str
    size: int
    sha256: str
    file_name: str
    season: int | None
    episode: int | None
    part: int | None
    duration: float | None
    probe: ProbedVideo | None
    main_audio: int | None
    default_subtitle: int | None
    playback: PlaybackState
    playback_error: str | None


class UpdateMedia(BaseModel):
    """
    Правка файла: название, номер сезона и серии, основная дорожка и субтитры

    У аудиокниги season — том, episode — глава, а part — фрагмент главы из нескольких файлов.

    default_subtitle=null выключает субтитры по умолчанию.
    """

    title: MediaTitle | None | MISSING = MISSING
    season: Number | None | MISSING = MISSING
    episode: Number | None | MISSING = MISSING
    part: Number | None | MISSING = MISSING
    main_audio: int | MISSING = MISSING
    default_subtitle: int | None | MISSING = MISSING


class ReadMedia(BaseObject):
    """
    Файл позиции с дорожками, выбором по умолчанию и адресами содержимого
    """

    model_config = ConfigDict(from_attributes=True)

    kind: MediaKind
    content_type: str
    size: int
    file_name: str
    title: str | None
    season: int | None
    episode: int | None
    part: int | None
    duration: float | None
    main_audio: int | None
    default_subtitle: int | None
    playback: PlaybackState
    playback_error: str | None
    created_at: datetime
    probe: ProbedVideo | None = Field(default=None, exclude=True)
    listened_at: datetime | None = Field(default=None, exclude=True)

    @computed_field
    @property
    def audio_tracks(self) -> list[AudioTrack]:
        """
        Звуковые дорожки видео
        """
        return self.probe.audio if self.probe else []

    @computed_field
    @property
    def subtitle_tracks(self) -> list[SubtitleTrack]:
        """
        Дорожки субтитров видео
        """
        return self.probe.subtitles if self.probe else []

    @computed_field
    @property
    def content_url(self) -> str:
        """
        Исходный файл для скачивания
        """
        return media_url(self.id_, "content")

    @computed_field
    @property
    def stream_url(self) -> str:
        """
        Файл для просмотра: перепакованный MP4 или исходный, если браузер его играет
        """
        return media_url(self.id_, "stream")

    @computed_field
    @property
    def subtitles_url(self) -> str:
        """
        Начало адреса субтитров: к нему добавляется номер дорожки
        """
        return media_url(self.id_, "subtitles")


class AddedMedia(ReadMedia):
    """
    Загруженный файл или уже имеющийся у позиции такой же
    """

    duplicate: bool = False


class AddedImage(BaseModel):
    """
    Новый кадр или уже имеющийся у позиции такой же
    """

    id: UUID
    duplicate: bool = False
