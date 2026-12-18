"""
Общий HTTP-клиент внутреннего сервиса с переводом сбоев в ошибку адаптера
"""

from collections.abc import Collection, Mapping
from http import HTTPStatus
from typing import Any, ClassVar, Final

import httpx

MALFORMED_ANSWER: Final = "{service} прислал непонятный ответ"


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

    async def _page_items(
        self, path: str, params: Mapping[str, Any] | None = None
    ) -> list[Mapping[str, Any]]:
        """
        Записи страницы списка из поля items; непонятный ответ — ошибка адаптера
        """
        response = await self._send("GET", path, params=params)
        try:
            items = response.json().get("items")
        except (ValueError, AttributeError):
            raise self._malformed() from None
        if not isinstance(items, list) or not all(isinstance(item, Mapping) for item in items):
            raise self._malformed()
        return items

    def _malformed(self) -> Exception:
        """
        Ошибка адаптера о непонятном ответе сервиса
        """
        return self.unavailable_error(MALFORMED_ANSWER.format(service=self.service_name))
