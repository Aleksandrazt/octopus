"""
Зависимости FastAPI, собранные при запуске приложения
"""

from collections.abc import Awaitable, Callable

from fastapi import Request


def state_dependency[T](name: str, kind: type[T]) -> Callable[[Request], Awaitable[T]]:
    """
    Создаёт зависимость, которая выдаёт объект из состояния приложения

    Объект создаётся в lifespan и сохраняется в app.state под именем name,
    а kind задаёт тип результата для аннотаций обработчиков.
    """

    async def dependency(request: Request) -> T:
        """
        Возвращает объект, сохранённый при сборке приложения
        """
        return getattr(request.app.state, name)

    return dependency
