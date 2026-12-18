"""
Клиент заметок: новая запись во «Входящих», карточка, отметки, списки и заготовка поста
"""

from collections.abc import Mapping, Sequence
from http import HTTPStatus
from typing import Any, Final

from services.telegram.contracts import SectionUnavailableError
from services.telegram.models import NOTE, NOTES, Note
from services.telegram.section_client import SectionClient

ITEMS_PATH: Final = "/notes/items"
NEWEST_FIRST: Final = {"sort_by": "updated_at", "direction": "desc"}
ACTIVE_GOAL: Final = "active"
GOAL_KIND: Final = "goal"
NOTE_KIND: Final = "note"
POST_UNAVAILABLE: Final = "Заготовку поста сейчас не создать"


class HttpNotes(SectionClient):
    """
    Заметки через API сервиса Notes
    """

    service_name = "Заметки"

    async def create(self, body: str, tags: Sequence[str], kind: str = NOTE_KIND) -> str:
        """
        Сохранить текст во «Входящие» заметкой, идеей или целью и вернуть id записи
        """
        payload = {"body": body, "tags": list(tags), "kind": kind}
        return await self._created(ITEMS_PATH, json=payload)

    async def delete(self, note_id: str) -> bool:
        """
        Удалить запись; повторное удаление сообщает, что её уже нет
        """
        return await self._bulk_delete(ITEMS_PATH, note_id)

    async def note(self, note_id: str) -> Note | None:
        """
        Запись с шагами или None, если её нет
        """
        return await self._found(NOTE, f"{ITEMS_PATH}/{note_id}")

    async def update(self, note_id: str, fields: Mapping[str, Any]) -> bool:
        """
        Изменить поля записи; False, если записи нет
        """
        return await self._exists_after("PATCH", f"{ITEMS_PATH}/{note_id}", json=dict(fields))

    async def recent(self, limit: int) -> list[Note]:
        """
        Последние изменённые записи без архива
        """
        return await self._listing({**NEWEST_FIRST, "limit": limit})

    async def search(self, text: str, limit: int) -> list[Note]:
        """
        Записи, найденные по словам, началу слова или тексту шагов
        """
        return await self._listing({**NEWEST_FIRST, "limit": limit, "search": text})

    async def goals(self, limit: int) -> list[Note]:
        """
        Активные цели, сначала недавно изменённые
        """
        return await self._listing(
            {**NEWEST_FIRST, "limit": limit, "kind": GOAL_KIND, "goal_status": ACTIVE_GOAL}
        )

    async def draft_post(self, note_id: str) -> bool:
        """
        Создать заготовку поста из записи; False, если записи нет

        Выключенные или недоступные публикации — понятная ошибка раздела.
        """
        response = await self._send(
            "POST",
            f"{ITEMS_PATH}/{note_id}/publication-draft",
            expected=(HTTPStatus.NOT_FOUND, HTTPStatus.SERVICE_UNAVAILABLE),
        )
        if response.status_code == HTTPStatus.SERVICE_UNAVAILABLE:
            raise SectionUnavailableError(response.json().get("detail") or POST_UNAVAILABLE)
        return response.status_code != HTTPStatus.NOT_FOUND

    async def _listing(self, params: Mapping[str, Any]) -> list[Note]:
        """
        Страница списка записей; непонятный ответ — ошибка раздела
        """
        return await self._items(NOTES, ITEMS_PATH, params)
