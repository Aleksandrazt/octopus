"""
Клиент публикаций: публикации в работе, заготовка поста из быстрой записи, картинки
и цитаты к публикации
"""

from collections.abc import Mapping
from http import HTTPStatus
from typing import Any, Final

from services.common.service_client import ServiceClient
from services.telegram.contracts import SectionUnavailableError
from services.telegram.files import upload_name

PUBLICATIONS_PATH: Final = "/publications"
# Публикации, с которыми ещё работают: заготовки и тексты в работе
OPEN_STATUSES: Final = ("draft", "in_progress")
UPLOAD_SECONDS: Final = 60


class HttpPublications(ServiceClient):
    """
    Заготовки постов через API сервиса Publications
    """

    service_name = "Публикации"
    unavailable_error = SectionUnavailableError

    async def recent(self, limit: int) -> list[Mapping[str, Any]]:
        """
        Заготовки и публикации в работе, недавно изменённые первыми
        """
        params = {
            "status": list(OPEN_STATUSES),
            "sort_by": "updated_at",
            "direction": "desc",
            "limit": limit,
        }
        items = (await self._send("GET", PUBLICATIONS_PATH, params=params)).json().get("items")
        if not isinstance(items, list):
            raise SectionUnavailableError(f"{self.service_name} прислал непонятный ответ")
        return items

    async def add_illustration(
        self, publication_id: str, content: bytes, content_type: str, caption: str | None
    ) -> bool:
        """
        Добавить картинку в конец альбома публикации; False, если публикации нет
        """
        response = await self._send(
            "POST",
            f"{PUBLICATIONS_PATH}/{publication_id}/illustrations",
            files={"file": (upload_name(content_type), content, content_type)},
            data={"caption": caption} if caption else {},
            timeout=UPLOAD_SECONDS,
            expected=(HTTPStatus.NOT_FOUND,),
        )
        return response.status_code != HTTPStatus.NOT_FOUND

    async def add_quote(self, publication_id: str, text: str, source: str | None) -> bool:
        """
        Добавить цитату в конец списка публикации; False, если публикации нет
        """
        payload = {"text": text} | ({"source": source} if source else {})
        response = await self._send(
            "POST",
            f"{PUBLICATIONS_PATH}/{publication_id}/quotes",
            json=payload,
            expected=(HTTPStatus.NOT_FOUND,),
        )
        return response.status_code != HTTPStatus.NOT_FOUND

    async def create(self, title: str, text: str) -> str:
        """
        Создать заготовку поста с заголовком и текстом в HTML и вернуть её id
        """
        response = await self._send("POST", PUBLICATIONS_PATH, json={"title": title, "text": text})
        return response.json()["id"]

    async def publication(self, publication_id: str) -> Mapping[str, Any] | None:
        """
        Публикация или None, если её нет
        """
        response = await self._send(
            "GET", f"{PUBLICATIONS_PATH}/{publication_id}", expected=(HTTPStatus.NOT_FOUND,)
        )
        return None if response.status_code == HTTPStatus.NOT_FOUND else response.json()

    async def delete(self, publication_id: str) -> bool:
        """
        Удалить заготовку; повторное удаление сообщает, что её уже нет
        """
        response = await self._send(
            "POST", f"{PUBLICATIONS_PATH}/bulk-delete", json=[publication_id]
        )
        return bool(response.json().get("deleted"))
