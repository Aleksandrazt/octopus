"""
Клиент дневника: последние записи, новая запись с фото, её чтение и удаление
"""

from collections.abc import Mapping
from datetime import date
from http import HTTPStatus
from typing import Any, Final

from services.common.service_client import ServiceClient
from services.telegram.contracts import SectionUnavailableError
from services.telegram.files import upload_name
from services.telegram.workout import EXERCISES_FIELD

ENTRIES_PATH: Final = "/diary/entries"
TEMPLATES_PATH: Final = "/diary/templates"
LIST_KIND: Final = "list"
# Колонки, по которым список упражнений узнаётся без названия типа: его можно переименовать
EXERCISE_COLUMNS: Final = frozenset({"name", "reps"})
UPLOAD_SECONDS: Final = 60


class HttpDiary(ServiceClient):
    """
    Дневник через API сервиса Diary
    """

    service_name = "Дневник"
    unavailable_error = SectionUnavailableError

    async def add(self, day: date, text: str) -> str:
        """
        Добавить обычную запись за день и вернуть её id
        """
        payload = {"entry_date": day.isoformat()} | ({"text": text} if text else {})
        response = await self._send("POST", ENTRIES_PATH, json=payload)
        return response.json()["id"]

    async def recent(self, limit: int) -> list[Mapping[str, Any]]:
        """
        Последние записи, сначала новые
        """
        items = (await self._send("GET", ENTRIES_PATH, params={"limit": limit})).json().get("items")
        if not isinstance(items, list):
            raise SectionUnavailableError(f"{self.service_name} прислал непонятный ответ")
        return items

    async def add_photo(
        self, entry_id: str, content: bytes, content_type: str, caption: str | None
    ) -> bool:
        """
        Прикрепить фото или видео; такой же файл за день дневник не дублирует. False, если
        записи нет
        """
        response = await self._send(
            "POST",
            f"{ENTRIES_PATH}/{entry_id}/photos",
            files={"file": (upload_name(content_type), content, content_type)},
            data={"caption": caption} if caption else {},
            timeout=UPLOAD_SECONDS,
            expected=(HTTPStatus.NOT_FOUND,),
        )
        return response.status_code != HTTPStatus.NOT_FOUND

    async def entry(self, entry_id: str) -> Mapping[str, Any] | None:
        """
        Запись или None, если её нет
        """
        response = await self._send(
            "GET", f"{ENTRIES_PATH}/{entry_id}", expected=(HTTPStatus.NOT_FOUND,)
        )
        return None if response.status_code == HTTPStatus.NOT_FOUND else response.json()

    async def delete(self, entry_id: str) -> bool:
        """
        Удалить запись; повторное удаление сообщает, что её уже нет
        """
        response = await self._send("POST", f"{ENTRIES_PATH}/bulk-delete", json=[entry_id])
        return bool(response.json().get("deleted"))

    async def sport_template(self) -> str | None:
        """
        Тип записи со списком упражнений: поле exercises с колонками упражнения и повторов
        """
        for template in (await self._send("GET", TEMPLATES_PATH)).json():
            for field in template.get("fields", []):
                columns = {column["id"] for column in field.get("columns") or []}
                if (
                    field.get("id") == EXERCISES_FIELD
                    and field.get("kind") == LIST_KIND
                    and EXERCISE_COLUMNS <= columns
                ):
                    return str(template["id_"])
        return None

    async def template_entries(self, day: date, template_id: str) -> list[Mapping[str, Any]]:
        """
        Записи типа за день, сначала новые
        """
        params = {
            "date_from": day.isoformat(),
            "date_to": day.isoformat(),
            "template_id": template_id,
            "limit": 10,
        }
        items = (await self._send("GET", ENTRIES_PATH, params=params)).json().get("items")
        if not isinstance(items, list):
            raise SectionUnavailableError(f"{self.service_name} прислал непонятный ответ")
        return items

    async def template_history(self, template_id: str, limit: int) -> list[Mapping[str, Any]]:
        """
        Последние записи типа за все дни, сначала новые
        """
        params = {"template_id": template_id, "limit": limit}
        items = (await self._send("GET", ENTRIES_PATH, params=params)).json().get("items")
        if not isinstance(items, list):
            raise SectionUnavailableError(f"{self.service_name} прислал непонятный ответ")
        return items

    async def create_entry(
        self, day: date, title: str, template_id: str, values: Mapping[str, Any]
    ) -> str:
        """
        Новая особая запись за день
        """
        payload = {
            "entry_date": day.isoformat(),
            "title": title,
            "template_id": template_id,
            "values": dict(values),
        }
        return (await self._send("POST", ENTRIES_PATH, json=payload)).json()["id"]

    async def save_values(self, entry: Mapping[str, Any], values: Mapping[str, Any]) -> None:
        """
        Заменить значения полей; заголовок и текст передаются заново, иначе PATCH их сотрёт
        """
        payload = {"title": entry.get("title"), "text": entry.get("text"), "values": dict(values)}
        await self._send("PATCH", f"{ENTRIES_PATH}/{entry['id_']}", json=payload)
