"""
Приём загружаемых файлов на HTTP-границе
"""

from collections.abc import AsyncIterable, AsyncIterator
from http import HTTPStatus
from typing import Final

from fastapi import Request, UploadFile
from fastapi.responses import JSONResponse

from services.common.files import FileTooLargeError, UploadError

UPLOAD_CHUNK_BYTES: Final = 256 * 1024


async def upload_chunks(file: UploadFile) -> AsyncIterator[bytes]:
    """
    Читать загруженный файл частями, не держа его в памяти целиком
    """
    while chunk := await file.read(UPLOAD_CHUNK_BYTES):
        yield chunk


async def read_limited(chunks: AsyncIterable[bytes], max_bytes: int) -> bytes:
    """
    Прочитать поток частей целиком, не выходя за ограничение размера
    """
    content = bytearray()
    async for chunk in chunks:
        content.extend(chunk)
        if len(content) > max_bytes:
            raise FileTooLargeError(f"Файл больше {max_bytes} байт")
    return bytes(content)


async def upload_error_response(request: Request, exc: Exception) -> JSONResponse:
    """
    Вернуть 413 для слишком большого файла и 415 для неподдерживаемого формата
    """
    status = (
        HTTPStatus.REQUEST_ENTITY_TOO_LARGE
        if isinstance(exc, FileTooLargeError)
        else HTTPStatus.UNSUPPORTED_MEDIA_TYPE
    )
    detail = str(exc) if isinstance(exc, UploadError) else "Файл не принят"
    return JSONResponse(status_code=status, content={"detail": detail})
