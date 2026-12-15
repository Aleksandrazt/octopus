"""
Общий HTTP-клиент внутреннего сервиса с переводом сбоев в ошибку адаптера
"""

from collections.abc import Collection
from http import HTTPStatus
from typing import ClassVar

import httpx


class ServiceClient:
    """
    Запросы к соседнему сервису; наследник задаёт имя сервиса и класс ошибки
    """

    service_name: ClassVar[str]
    unavailable_error: ClassVar[type[Exception]]

    def __init__(self, http: httpx.AsyncClient, base_url: str) -> None:
        """
        Запомнить HTTP-клиент и адрес сервиса
        """
        self._http = http
        self._base_url = base_url.rstrip("/")

    async def _send(
        self, method: str, path: str, *, expected: Collection[HTTPStatus] = (), **kwargs
    ) -> httpx.Response:
        """
        Выполнить запрос; ответ с ошибкой вне ожидаемых кодов и сбой связи — ошибка адаптера
        """
        try:
            response = await self._http.request(method, f"{self._base_url}{path}", **kwargs)
        except httpx.RequestError:
            # Текст ошибки httpx содержит адрес, причину в сообщение не переносим
            raise self.unavailable_error(f"{self.service_name} недоступен") from None
        if response.status_code in expected:
            return response
        if response.is_error:
            raise self.unavailable_error(
                f"{self.service_name} ответил статусом {response.status_code}"
            )
        return response
