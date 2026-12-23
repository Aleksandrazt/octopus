"""
Безопасная отдача загруженных пользователем файлов

Файл отдаётся из того же origin, что и приложение, поэтому браузер не должен исполнять
его как страницу. Открыть в браузере можно только типы из inline_types, остальное
скачивается как application/octet-stream. nosniff запрещает угадывать тип по
содержимому, а песочница CSP отнимает у открытого документа скрипты и origin.
"""

from collections.abc import AsyncIterator, Collection
from typing import Final

from fastapi.responses import FileResponse, StreamingResponse

from services.common.files import ImageType, StoredContent, UnsupportedImageError
from services.common.responses import not_found

__all__ = [
    "DOWNLOAD_TYPE",
    "IMAGE_TYPES",
    "NOSNIFF",
    "PDF_TYPE",
    "SANDBOX",
    "image_response",
    "stored_file_response",
    "streamed_file_response",
]

DOWNLOAD_TYPE: Final = "application/octet-stream"
PDF_TYPE: Final = "application/pdf"
NOSNIFF: Final = {"X-Content-Type-Options": "nosniff"}
SANDBOX: Final = {"Content-Security-Policy": "sandbox"}
# Файл чужой системы по своему id не меняется: миниатюра и просмотр берут его из кэша браузера
PRIVATE_CACHE: Final = {"Cache-Control": "private, max-age=3600"}
INLINE: Final = "inline"
ATTACHMENT: Final = "attachment"
IMAGE_TYPES: Final = frozenset(ImageType)
# Встроенный просмотрщик PDF в Chrome не открывается в песочнице CSP
UNSANDBOXED_TYPES: Final = frozenset({PDF_TYPE})


def stored_file_response(
    content: StoredContent | None, detail: str, inline_types: Collection[str]
) -> FileResponse:
    """
    Отдать сохранённый файл с поддержкой Range или ответить 404

    Тип из inline_types открывается в браузере под своим MIME-типом, любой другой
    скачивается вложением с типом application/octet-stream.
    """
    if content is None:
        raise not_found(detail)
    inline = content.content_type in inline_types
    headers = NOSNIFF if content.content_type in UNSANDBOXED_TYPES else NOSNIFF | SANDBOX
    if not inline and content.file_name is None:
        # Без имени Starlette не пишет Content-Disposition, а скачать файл всё равно нужно
        headers = headers | {"Content-Disposition": ATTACHMENT}
    return FileResponse(
        content.path,
        media_type=content.content_type if inline else DOWNLOAD_TYPE,
        filename=content.file_name,
        content_disposition_type=INLINE if inline else ATTACHMENT,
        headers=headers,
    )


def image_response(content: StoredContent | None, detail: str) -> FileResponse:
    """
    Отдать проверенное по сигнатуре изображение для показа в браузере или ответить 404
    """
    return stored_file_response(content, detail, IMAGE_TYPES)


def streamed_file_response(head: bytes, rest: AsyncIterator[bytes]) -> StreamingResponse:
    """
    Передать файл чужой системы потоком, не сохраняя его

    Формат определяется по началу файла, а не по заявленному типу: изображение
    открывается в браузере, всё остальное скачивается вложением.
    """
    try:
        media_type, disposition = str(ImageType.detect(head)), INLINE
    except UnsupportedImageError:
        media_type, disposition = DOWNLOAD_TYPE, ATTACHMENT

    async def body() -> AsyncIterator[bytes]:
        """
        Первая часть и следом остальные
        """
        yield head
        async for chunk in rest:
            yield chunk

    return StreamingResponse(
        body(),
        media_type=media_type,
        headers=NOSNIFF | SANDBOX | PRIVATE_CACHE | {"Content-Disposition": disposition},
    )
