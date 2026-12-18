"""
Локальное хранилище загруженных изображений и видео
"""

import asyncio
import hashlib
from collections.abc import AsyncIterable, Awaitable, Callable, Iterable, Mapping
from contextlib import suppress
from dataclasses import dataclass, field
from enum import StrEnum
from pathlib import Path
from typing import IO, Final, Protocol, Self

__all__ = [
    "SIGNATURES",
    "Signature",
    "StoredContent",
    "FileTooLargeError",
    "ImageFiles",
    "ImageType",
    "LocalFileStorage",
    "MediaFiles",
    "StoredFile",
    "UnsupportedImageError",
    "UploadError",
    "UploadRules",
    "VideoType",
    "save_then_record",
]

SIGNATURE_BYTES: Final = 12
INVALID_KEYS: Final = frozenset({"", ".", ".."})


class UploadError(ValueError):
    """
    Загруженный файл нельзя сохранить
    """


class FileTooLargeError(UploadError):
    """
    Размер файла превышает допустимый
    """


class UnsupportedImageError(UploadError):
    """
    Содержимое файла не похоже на поддерживаемый формат
    """


class ImageType(StrEnum):
    """
    Поддерживаемые форматы изображений и их MIME-типы
    """

    JPEG = "image/jpeg"
    PNG = "image/png"
    GIF = "image/gif"
    WEBP = "image/webp"

    @classmethod
    def detect(cls, head: bytes) -> Self:
        """
        Определить формат по сигнатуре в начале файла, не доверяя заявленному типу
        """
        return cls(UploadRules.images(1).detect(head))


class VideoType(StrEnum):
    """
    Поддерживаемые форматы видео и их MIME-типы
    """

    MP4 = "video/mp4"
    QUICKTIME = "video/quicktime"
    WEBM = "video/webm"


IMAGES_ONLY: Final = "Поддерживаются изображения JPEG, PNG, GIF и WebP"
ISO_MEDIA_BOX: Final = b"ftyp"
QUICKTIME_BRAND: Final = b"qt  "
# Тем же контейнером ISO пользуются фото HEIC и AVIF: их не принимаем за видео
STILL_IMAGE_BRANDS: Final = frozenset(
    {b"heic", b"heix", b"hevc", b"heim", b"mif1", b"msf1", b"avif"}
)


def _iso_brand(head: bytes) -> bytes | None:
    """
    Вернуть бренд контейнера ISO из блока ftyp или None для других файлов
    """
    return head[8:12] if head[4:8] == ISO_MEDIA_BOX else None


def _is_mp4(head: bytes) -> bool:
    """
    Проверить, что файл — видео MP4, а не фото в том же контейнере
    """
    brand = _iso_brand(head)
    return brand is not None and brand != QUICKTIME_BRAND and brand not in STILL_IMAGE_BRANDS


type Signature = Callable[[bytes], bool]

SIGNATURES: Final[Mapping[str, Signature]] = {
    ImageType.JPEG: lambda head: head.startswith(b"\xff\xd8\xff"),
    ImageType.PNG: lambda head: head.startswith(b"\x89PNG\r\n\x1a\n"),
    ImageType.GIF: lambda head: head[:6] in (b"GIF87a", b"GIF89a"),
    ImageType.WEBP: lambda head: head[:4] == b"RIFF" and head[8:12] == b"WEBP",
    VideoType.MP4: _is_mp4,
    VideoType.QUICKTIME: lambda head: _iso_brand(head) == QUICKTIME_BRAND,
    VideoType.WEBM: lambda head: head.startswith(b"\x1a\x45\xdf\xa3"),
}


@dataclass(frozen=True, slots=True)
class UploadRules:
    """
    Допустимые форматы загрузки и предельный размер файла каждого формата

    signatures сопоставляет формат с проверкой начала файла; порядок важен, когда
    сигнатуры пересекаются. head_bytes — сколько байт начала нужно для проверки.
    """

    limits: Mapping[str, int]
    unsupported: str
    signatures: Mapping[str, Signature] = field(default_factory=lambda: SIGNATURES)
    head_bytes: int = SIGNATURE_BYTES

    @classmethod
    def images(cls, max_bytes: int) -> Self:
        """
        Правила для изображений с общим ограничением размера
        """
        return cls(dict.fromkeys(ImageType, max_bytes), IMAGES_ONLY)

    @property
    def max_bytes(self) -> int:
        """
        Наибольший размер среди форматов: действует, пока формат ещё не определён
        """
        return max(self.limits.values())

    def detect(self, head: bytes) -> str:
        """
        Определить допустимый формат по сигнатуре, не доверяя заявленному типу
        """
        for media_type in self.limits:
            if self.signatures[media_type](head):
                return media_type
        raise UnsupportedImageError(self.unsupported)

    def limit(self, media_type: str | None) -> int:
        """
        Предельный размер определённого формата или общий, пока формат неизвестен
        """
        return self.max_bytes if media_type is None else self.limits[media_type]


@dataclass(frozen=True, slots=True)
class StoredFile:
    """
    Сохранённый файл с проверенным форматом и размером
    """

    key: str
    content_type: str
    size: int
    # SHA-256 содержимого в шестнадцатеричном виде: по нему находятся одинаковые файлы
    sha256: str


@dataclass(frozen=True, slots=True)
class StoredContent:
    """
    Содержимое сохранённого файла для ответа: путь на диске, MIME-тип и имя для скачивания
    """

    path: Path
    content_type: str
    file_name: str | None = None

    async def exists(self) -> bool:
        """
        Проверить, что файл есть на диске, не держа цикл событий на обращении к диску
        """
        return await asyncio.to_thread(self.path.is_file)

    async def read(self) -> bytes:
        """
        Прочитать файл целиком, не держа цикл событий на обращении к диску
        """
        return await asyncio.to_thread(self.path.read_bytes)


class ImageFiles(Protocol):
    """
    Файловое хранилище изображений
    """

    def path(self, key: str) -> Path:
        """
        Возвращает путь к файлу
        """
        ...

    async def content(self, key: str, content_type: str) -> StoredContent | None:
        """
        Возвращает файл с типом или None, если файла нет на диске
        """
        ...

    async def save_image(
        self, key: str, chunks: AsyncIterable[bytes], max_bytes: int
    ) -> StoredFile:
        """
        Сохраняет проверенное изображение
        """
        ...

    async def delete(self, keys: Iterable[str]) -> None:
        """
        Удаляет файлы
        """
        ...


class MediaFiles(ImageFiles, Protocol):
    """
    Файловое хранилище, принимающее форматы по правилам загрузки
    """

    async def save(self, key: str, chunks: AsyncIterable[bytes], rules: UploadRules) -> StoredFile:
        """
        Сохраняет файл допустимого формата и размера
        """
        ...

    async def sha256(self, key: str) -> str:
        """
        Считает SHA-256 сохранённого файла
        """
        ...


async def save_then_record[T](
    files: MediaFiles,
    key: str,
    chunks: AsyncIterable[bytes],
    rules: UploadRules,
    record: Callable[[StoredFile], Awaitable[T]],
) -> T:
    """
    Сохранить файл, затем записать метаданные; при ошибке записи удалить файл

    Файл сохраняется первым, чтобы метаданные не ссылались на отсутствующий файл.
    """
    stored = await files.save(key, chunks, rules)
    try:
        return await record(stored)
    except BaseException:
        await files.delete([stored.key])
        raise


def _write_chunk(file: IO[bytes], digest: "hashlib._Hash", chunk: bytes) -> None:
    """
    Дописать часть файла и учесть её в хеше
    """
    digest.update(chunk)
    file.write(chunk)


def _file_sha256(path: Path) -> str:
    """
    SHA-256 файла на диске
    """
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


class LocalFileStorage:
    """
    Хранит файлы в каталоге по ключу, выданному сервисом
    """

    def __init__(self, root: Path) -> None:
        """
        Создать корневой каталог при необходимости и запомнить его полный путь
        """
        root.mkdir(parents=True, exist_ok=True)
        self._root = root.resolve()

    def path(self, key: str) -> Path:
        """
        Вернуть путь к файлу, не выпуская ключ за пределы каталога

        Ключ проверяется без обращения к диску: на Windows resolve() файла, который
        в этот момент удаляет другая задача, возвращает путь с префиксом длинных путей
        и отличается от пути каталога.
        """
        path = self._root / key
        if key in INVALID_KEYS or path.parent != self._root or path.name != key:
            raise ValueError("Недопустимый ключ файла")
        return path

    async def content(self, key: str, content_type: str) -> StoredContent | None:
        """
        Вернуть файл по ключу с его типом или None, если файла нет на диске
        """
        stored = StoredContent(self.path(key), content_type)
        return stored if await stored.exists() else None

    async def save_image(
        self, key: str, chunks: AsyncIterable[bytes], max_bytes: int
    ) -> StoredFile:
        """
        Сохранить изображение потоком и удалить файл, если проверка не прошла
        """
        return await self.save(key, chunks, UploadRules.images(max_bytes))

    async def save(self, key: str, chunks: AsyncIterable[bytes], rules: UploadRules) -> StoredFile:
        """
        Сохранить файл потоком и удалить его, если формат или размер не подошли
        """
        path = self.path(key)
        partial = path.with_suffix(".part")
        try:
            media_type, size, digest = await self._write(partial, chunks, rules)
            await asyncio.to_thread(partial.replace, path)
        except BaseException:
            await asyncio.to_thread(partial.unlink, missing_ok=True)
            raise
        return StoredFile(key=key, content_type=media_type, size=size, sha256=digest)

    async def sha256(self, key: str) -> str:
        """
        Посчитать SHA-256 файла, не держа цикл событий на больших видео
        """
        return await asyncio.to_thread(_file_sha256, self.path(key))

    async def _write(
        self, path: Path, chunks: AsyncIterable[bytes], rules: UploadRules
    ) -> tuple[str, int, str]:
        """
        Записать поток в файл, проверив сигнатуру и ограничение размера её формата

        Хеш считается по ходу записи, чтобы не читать большой файл второй раз.
        """
        digest = hashlib.sha256()
        head = b""
        size = 0
        media_type: str | None = None
        with await asyncio.to_thread(path.open, "wb") as file:
            async for chunk in chunks:
                size += len(chunk)
                if media_type is None and len(head) < rules.head_bytes:
                    head = (head + chunk)[: rules.head_bytes]
                    if len(head) == rules.head_bytes:
                        media_type = rules.detect(head)
                if size > (limit := rules.limit(media_type)):
                    raise FileTooLargeError(f"Файл больше {limit} байт")
                await asyncio.to_thread(_write_chunk, file, digest, chunk)
        return media_type or rules.detect(head), size, digest.hexdigest()

    async def delete(self, keys: Iterable[str]) -> None:
        """
        Удалить файлы, которые ещё существуют
        """
        for key in keys:
            with suppress(FileNotFoundError):
                await asyncio.to_thread(self.path(key).unlink)
