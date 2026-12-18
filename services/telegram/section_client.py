"""
Общая основа клиентов разделов: сбой связи и непонятный ответ — ошибка «раздел недоступен»
"""

from collections.abc import Mapping
from http import HTTPStatus
from typing import Any, Final

import httpx
from pydantic import TypeAdapter, ValidationError

from services.common.service_client import ServiceClient
from services.telegram.contracts import SectionUnavailableError
from services.telegram.models import CREATED, DELETED

BULK_DELETE: Final = "bulk-delete"


class SectionClient(ServiceClient):
    """
    Клиент раздела: ответы проверяются моделями, ошибки становятся понятным ответом бота
    """

    unavailable_error = SectionUnavailableError

    def _parsed[T](self, adapter: TypeAdapter[T], response: httpx.Response) -> T:
        """
        Тело ответа по модели; ответ не в JSON или без нужных полей — ошибка раздела
        """
        try:
            return adapter.validate_json(response.content)
        except ValidationError:
            raise self._malformed() from None

    def _checked[T](self, adapter: TypeAdapter[T], payload: object) -> T:
        """
        Уже разобранные данные по модели; без нужных полей — ошибка раздела
        """
        try:
            return adapter.validate_python(payload)
        except ValidationError:
            raise self._malformed() from None

    async def _items[T](
        self, adapter: TypeAdapter[T], path: str, params: Mapping[str, Any] | None = None
    ) -> T:
        """
        Записи страницы списка по модели
        """
        return self._checked(adapter, await self._page_items(path, params))

    async def _found[T](self, adapter: TypeAdapter[T], path: str) -> T | None:
        """
        Запись по адресу или None, если её нет
        """
        response = await self._send("GET", path, expected=(HTTPStatus.NOT_FOUND,))
        if response.status_code == HTTPStatus.NOT_FOUND:
            return None
        return self._parsed(adapter, response)

    async def _created(self, path: str, **kwargs: Any) -> str:
        """
        Создать запись и вернуть её id
        """
        return self._parsed(CREATED, await self._send("POST", path, **kwargs))["id"]

    async def _exists_after(self, method: str, path: str, **kwargs: Any) -> bool:
        """
        Выполнить запрос к записи; False, если записи нет
        """
        response = await self._send(method, path, expected=(HTTPStatus.NOT_FOUND,), **kwargs)
        return response.status_code != HTTPStatus.NOT_FOUND

    async def _bulk_delete(self, path: str, record_id: str) -> bool:
        """
        Удалить запись; повторное удаление сообщает, что её уже нет
        """
        response = await self._send("POST", f"{path}/{BULK_DELETE}", json=[record_id])
        return bool(self._parsed(DELETED, response).get("deleted"))
