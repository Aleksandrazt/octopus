"""
Общие обработчики ошибок асинхронных операций
"""

from functools import wraps

from fastapi import HTTPException


def http_error(errors: tuple[type[Exception], ...], status: int, detail: str | None):
    """
    Преобразует ошибки зависимости в HTTP-ответ сервиса
    """

    def decorate(operation):
        """
        Сохраняет сигнатуру обработчика FastAPI
        """

        @wraps(operation)
        async def wrapped(*args, **kwargs):
            """
            Выполняет операцию с переводом ожидаемых исключений
            """
            try:
                return await operation(*args, **kwargs)
            except errors as exc:
                raise HTTPException(status, detail or str(exc)) from exc

        return wrapped

    return decorate
