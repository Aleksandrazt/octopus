"""
Форматы файлов кино, сериалов и книг, которые трекер принимает к позициям
"""

from collections.abc import Mapping
from enum import StrEnum
from typing import Final

from services.common.files import SIGNATURES, Signature, UploadRules, VideoType
from services.tracker.enums import MediaKind

EBML_MAGIC: Final = b"\x1a\x45\xdf\xa3"
MATROSKA_DOCTYPE: Final = b"matroska"
TS_SYNC: Final = 0x47
TS_PACKET: Final = 188
EPUB_MIMETYPE: Final = b"mimetypeapplication/epub+zip"
# Начало файла, по которому узнаётся формат: FB2 объявляет корневой элемент после XML-шапки
MEDIA_HEAD_BYTES: Final = 512
UNSUPPORTED_MEDIA: Final = (
    "Поддерживаются видео MP4, MOV, MKV, WebM, AVI и TS и книги PDF, EPUB, FB2, DjVu и MOBI"
)


class MovieType(StrEnum):
    """
    Видео, которые браузер не играет напрямую: их перепаковывает ffmpeg
    """

    MATROSKA = "video/x-matroska"
    AVI = "video/x-msvideo"
    MPEG_TS = "video/mp2t"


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


# Порядок важен: MKV проверяется раньше WebM, потому что у них общая сигнатура EBML
MEDIA_SIGNATURES: Final[Mapping[str, Signature]] = {
    VideoType.MP4: SIGNATURES[VideoType.MP4],
    VideoType.QUICKTIME: SIGNATURES[VideoType.QUICKTIME],
    MovieType.MATROSKA: _is_matroska,
    VideoType.WEBM: _is_ebml,
    MovieType.AVI: lambda head: head[:4] == b"RIFF" and head[8:12] == b"AVI ",
    MovieType.MPEG_TS: _is_mpeg_ts,
    BookType.PDF: lambda head: head.startswith(b"%PDF-"),
    BookType.EPUB: lambda head: head.startswith(b"PK\x03\x04") and head[30:58] == EPUB_MIMETYPE,
    BookType.FB2: lambda head: b"<FictionBook" in head,
    BookType.DJVU: lambda head: head.startswith(b"AT&TFORM"),
    BookType.MOBI: lambda head: head[60:68] in (b"BOOKMOBI", b"TEXtREAd"),
}

VIDEO_TYPES: Final = frozenset({*VideoType, *MovieType})
# Эти видео браузер открывает сам, если внутри поддерживаемые кодеки
BROWSER_CONTAINERS: Final = frozenset({VideoType.MP4, VideoType.WEBM})
WEBVTT: Final = "text/vtt"
# В браузере открываются только видео, PDF в читалке и субтитры дорожкой <track>.
# Остальное, в том числе FB2 (XML со скриптами), скачивается вложением
INLINE_MEDIA_TYPES: Final = frozenset({*VIDEO_TYPES, BookType.PDF, WEBVTT})


def media_kind(content_type: str) -> MediaKind:
    """
    Вид файла по его проверенному MIME-типу
    """
    return MediaKind.VIDEO if content_type in VIDEO_TYPES else MediaKind.DOCUMENT


def media_rules(max_video_bytes: int, max_document_bytes: int) -> UploadRules:
    """
    Правила загрузки файлов позиций: у видео и книг свои ограничения размера
    """
    limits = {
        media_type: max_video_bytes if media_type in VIDEO_TYPES else max_document_bytes
        for media_type in MEDIA_SIGNATURES
    }
    return UploadRules(limits, UNSUPPORTED_MEDIA, MEDIA_SIGNATURES, MEDIA_HEAD_BYTES)
