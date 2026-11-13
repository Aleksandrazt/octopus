"""
Кастомные декораторы
"""

from functools import wraps

import httpx
from fastapi import HTTPException


def translate_service_errors(service: str):
    """
    Обработка ошибок при вызове
    """

    def decorate(func):
        @wraps(func)
        async def wrapper(*args, **kwargs):
            try:
                return await func(*args, **kwargs)
            except httpx.RequestError as exc:
                raise HTTPException(503, f"{service} is unavailable") from exc
            except httpx.HTTPStatusError as exc:
                raise HTTPException(502, f"{service} returned an error") from exc

        return wrapper

    return decorate
