"""
Локальное хранилище загруженных изображений
"""

import asyncio
from collections.abc import AsyncIterable, Awaitable, Callable, Iterable
from contextlib import suppress
from dataclasses import dataclass
from enum import StrEnum
from pathlib import Path
from typing import Final, Protocol, Self

__all__ = [
    "FileTooLargeError",
    "ImageFiles",
    "ImageType",
    "LocalFileStorage",
    "StoredFile",
    "UnsupportedImageError",
    "UploadError",
    "save_then_record",
]

SIGNATURE_BYTES: Final = 12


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
    Содержимое файла не похоже на поддерживаемое изображение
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
        for image_type, matches in _SIGNATURES.items():
            if matches(head):
                return cls(image_type)
        raise UnsupportedImageError("Поддерживаются изображения JPEG, PNG, GIF и WebP")


_SIGNATURES: Final = {
    ImageType.JPEG: lambda head: head.startswith(b"\xff\xd8\xff"),
    ImageType.PNG: lambda head: head.startswith(b"\x89PNG\r\n\x1a\n"),
    ImageType.GIF: lambda head: head[:6] in (b"GIF87a", b"GIF89a"),
    ImageType.WEBP: lambda head: head[:4] == b"RIFF" and head[8:12] == b"WEBP",
}


@dataclass(frozen=True, slots=True)
class StoredFile:
    """
    Сохранённый файл с проверенным форматом и размером
    """

    key: str
    content_type: ImageType
    size: int


class ImageFiles(Protocol):
    """
    Файловое хранилище изображений
    """

    def path(self, key: str) -> Path:
        """
        Возвращает путь к файлу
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


async def save_then_record[T](
    files: ImageFiles,
    key: str,
    chunks: AsyncIterable[bytes],
    max_bytes: int,
    record: Callable[[StoredFile], Awaitable[T]],
) -> T:
    """
    Сохранить изображение, затем записать метаданные; при ошибке записи удалить файл

    Файл сохраняется первым, чтобы метаданные не ссылались на отсутствующий файл.
    """
    stored = await files.save_image(key, chunks, max_bytes)
    try:
        return await record(stored)
    except BaseException:
        await files.delete([stored.key])
        raise


class LocalFileStorage:
    """
    Хранит файлы в каталоге по ключу, выданному сервисом
    """

    def __init__(self, root: Path) -> None:
        """
        Запомнить корневой каталог и создать его при необходимости
        """
        self._root = root
        root.mkdir(parents=True, exist_ok=True)

    def path(self, key: str) -> Path:
        """
        Вернуть путь к файлу, не выпуская ключ за пределы каталога
        """
        path = (self._root / key).resolve()
        if path.parent != self._root.resolve():
            raise ValueError("Недопустимый ключ файла")
        return path

    async def save_image(
        self, key: str, chunks: AsyncIterable[bytes], max_bytes: int
    ) -> StoredFile:
        """
        Сохранить изображение потоком и удалить файл, если проверка не прошла
        """
        path = self.path(key)
        partial = path.with_suffix(".part")
        try:
            image_type, size = await self._write(partial, chunks, max_bytes)
            await asyncio.to_thread(partial.replace, path)
        except BaseException:
            await asyncio.to_thread(partial.unlink, missing_ok=True)
            raise
        return StoredFile(key=key, content_type=image_type, size=size)

    async def _write(
        self, path: Path, chunks: AsyncIterable[bytes], max_bytes: int
    ) -> tuple[ImageType, int]:
        """
        Записать поток в файл, проверив сигнатуру и ограничение размера
        """
        head = b""
        size = 0
        image_type: ImageType | None = None
        with await asyncio.to_thread(path.open, "wb") as file:
            async for chunk in chunks:
                size += len(chunk)
                if size > max_bytes:
                    raise FileTooLargeError(f"Файл больше {max_bytes} байт")
                if image_type is None:
                    head = (head + chunk)[:SIGNATURE_BYTES]
                    if len(head) >= SIGNATURE_BYTES:
                        image_type = ImageType.detect(head)
                await asyncio.to_thread(file.write, chunk)
        return image_type or ImageType.detect(head), size

    async def delete(self, keys: Iterable[str]) -> None:
        """
        Удалить файлы, которые ещё существуют
        """
        for key in keys:
            with suppress(FileNotFoundError):
                await asyncio.to_thread(self.path(key).unlink)
