"""
Форматы файлов кино, сериалов, книг и аудиокниг, которые трекер принимает к позициям
"""

from collections.abc import Mapping
from enum import StrEnum
from typing import Final

from services.common.files import SIGNATURES, Signature, UploadRules, VideoType
from services.tracker.enums import MediaKind
from services.tracker.schema.media import ProbedVideo

EBML_MAGIC: Final = b"\x1a\x45\xdf\xa3"
MATROSKA_DOCTYPE: Final = b"matroska"
TS_SYNC: Final = 0x47
# Бренды контейнера ISO у звука без видео: M4A, аудиокниги M4B и защищённый вариант M4P
AUDIO_BRANDS: Final = frozenset({b"M4A ", b"M4B ", b"M4P "})
TS_PACKET: Final = 188
EPUB_MIMETYPE: Final = b"mimetypeapplication/epub+zip"
# Начало файла, по которому узнаётся формат: FB2 объявляет корневой элемент после XML-шапки
MEDIA_HEAD_BYTES: Final = 512
UNSUPPORTED_MEDIA: Final = (
    "Поддерживаются видео MP4, MOV, MKV, WebM, AVI и TS, аудио MP3, M4A, M4B, OGG, FLAC, WAV"
    " и AAC и книги PDF, EPUB, FB2, DjVu и MOBI"
)


class MovieType(StrEnum):
    """
    Видео, которые браузер не играет напрямую: их перепаковывает ffmpeg
    """

    MATROSKA = "video/x-matroska"
    AVI = "video/x-msvideo"
    MPEG_TS = "video/mp2t"


class AudioType(StrEnum):
    """
    Форматы звука, которые браузер играет сам
    """

    MP3 = "audio/mpeg"
    MP4 = "audio/mp4"
    AAC = "audio/aac"
    OGG = "audio/ogg"
    FLAC = "audio/flac"
    WAV = "audio/wav"


class BookType(StrEnum):
    """
    Форматы книг и документов
    """

    PDF = "application/pdf"
    EPUB = "application/epub+zip"
    FB2 = "application/x-fictionbook+xml"
    DJVU = "image/vnd.djvu"
    MOBI = "application/x-mobipocket-ebook"


def _is_ebml(head: bytes) -> bool:
    """
    Контейнер EBML: так начинаются и MKV, и WebM
    """
    return head.startswith(EBML_MAGIC)


def _is_matroska(head: bytes) -> bool:
    """
    MKV отличается от WebM типом документа EBML в заголовке
    """
    return _is_ebml(head) and MATROSKA_DOCTYPE in head[:64]


def _is_mpeg_ts(head: bytes) -> bool:
    """
    Транспортный поток MPEG: байт синхронизации в начале двух пакетов подряд
    """
    return len(head) > TS_PACKET and head[0] == TS_SYNC and head[TS_PACKET] == TS_SYNC


def _is_mp3(head: bytes) -> bool:
    """
    MP3: тег ID3 в начале или сразу заголовок кадра MPEG Layer III
    """
    return head.startswith(b"ID3") or (
        len(head) > 1 and head[0] == 0xFF and head[1] & 0xE0 == 0xE0 and head[1] & 0x06 == 0x02
    )


def _is_adts(head: bytes) -> bool:
    """
    Поток AAC: синхрослово ADTS с нулевыми битами слоя, которыми он отличается от MP3
    """
    return len(head) > 1 and head[0] == 0xFF and head[1] & 0xF6 == 0xF0


# Порядок важен: MKV проверяется раньше WebM, потому что у них общая сигнатура EBML,
# а M4A и M4B — раньше MP4, потому что у них общий контейнер ISO
MEDIA_SIGNATURES: Final[Mapping[str, Signature]] = {
    AudioType.MP4: lambda head: head[4:8] == b"ftyp" and head[8:12] in AUDIO_BRANDS,
    VideoType.MP4: SIGNATURES[VideoType.MP4],
    VideoType.QUICKTIME: SIGNATURES[VideoType.QUICKTIME],
    MovieType.MATROSKA: _is_matroska,
    VideoType.WEBM: _is_ebml,
    MovieType.AVI: lambda head: head[:4] == b"RIFF" and head[8:12] == b"AVI ",
    MovieType.MPEG_TS: _is_mpeg_ts,
    AudioType.MP3: _is_mp3,
    AudioType.AAC: _is_adts,
    AudioType.OGG: lambda head: head.startswith(b"OggS"),
    AudioType.FLAC: lambda head: head.startswith(b"fLaC"),
    AudioType.WAV: lambda head: head[:4] == b"RIFF" and head[8:12] == b"WAVE",
    BookType.PDF: lambda head: head.startswith(b"%PDF-"),
    BookType.EPUB: lambda head: head.startswith(b"PK\x03\x04") and head[30:58] == EPUB_MIMETYPE,
    BookType.FB2: lambda head: b"<FictionBook" in head,
    BookType.DJVU: lambda head: head.startswith(b"AT&TFORM"),
    BookType.MOBI: lambda head: head[60:68] in (b"BOOKMOBI", b"TEXtREAd"),
}

VIDEO_TYPES: Final = frozenset({*VideoType, *MovieType})
AUDIO_TYPES: Final = frozenset(AudioType)
# Общий предел размера у видео и звука: аудиокнига одним файлом M4B весит больше гигабайта
PLAYED_TYPES: Final = VIDEO_TYPES | AUDIO_TYPES
# Эти видео браузер открывает сам, если внутри поддерживаемые кодеки
BROWSER_CONTAINERS: Final = frozenset({VideoType.MP4, VideoType.WEBM})
WEBVTT: Final = "text/vtt"
# В браузере открываются только видео, звук, PDF в читалке и субтитры дорожкой <track>.
# Остальное, в том числе FB2 (XML со скриптами), скачивается вложением
INLINE_MEDIA_TYPES: Final = frozenset({*PLAYED_TYPES, BookType.PDF, WEBVTT})


def media_kind(content_type: str) -> MediaKind:
    """
    Вид файла по его проверенному MIME-типу
    """
    if content_type in AUDIO_TYPES:
        return MediaKind.AUDIO
    return MediaKind.VIDEO if content_type in VIDEO_TYPES else MediaKind.DOCUMENT


def actual_type(content_type: str, probe: ProbedVideo | None) -> str:
    """
    Тип файла с учётом его дорожек: MP4 без видео — это звук, а не фильм

    Часть программ сохраняет M4A и M4B с брендом обычного MP4, и по началу файла
    их от видео не отличить.
    """
    sound_only = probe is not None and probe.video is None and bool(probe.audio)
    return AudioType.MP4 if content_type == VideoType.MP4 and sound_only else content_type


def media_rules(max_video_bytes: int, max_document_bytes: int) -> UploadRules:
    """
    Правила загрузки файлов позиций: у видео со звуком и у книг свои ограничения размера
    """
    limits = {
        media_type: max_video_bytes if media_type in PLAYED_TYPES else max_document_bytes
        for media_type in MEDIA_SIGNATURES
    }
    return UploadRules(limits, UNSUPPORTED_MEDIA, MEDIA_SIGNATURES, MEDIA_HEAD_BYTES)
