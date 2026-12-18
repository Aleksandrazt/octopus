"""
Клиент плана дня: собранный день, отметка, добавление и удаление дел
"""

from collections.abc import Mapping
from datetime import date
from http import HTTPStatus
from typing import Any, Final

from services.common.service_client import ServiceClient
from services.telegram.contracts import SectionUnavailableError

MANUAL_SOURCE: Final = "manual"


class HttpPlanner(ServiceClient):
    """
    План дня через API сервиса Planner
    """

    service_name = "План дня"
    unavailable_error = SectionUnavailableError

    async def day(self, day: date, tz: str) -> Mapping[str, Any]:
        """
        Дела, повторения регулярных дел и события календаря на день
        """
        response = await self._send("GET", f"/planner/days/{day.isoformat()}", params={"tz": tz})
        return response.json()

    async def set_done(self, item_id: str, done: bool) -> bool:
        """
        Отметить дело; повторная отметка тем же значением ничего не меняет
        """
        response = await self._send(
            "PATCH",
            f"/planner/items/{item_id}",
            json={"done": done},
            expected=(HTTPStatus.NOT_FOUND,),
        )
        return response.status_code != HTTPStatus.NOT_FOUND

    async def add_item(
        self,
        day: date,
        title: str,
        notes: str | None = None,
        source: str = MANUAL_SOURCE,
        source_ref: str | None = None,
    ) -> str:
        """
        Добавить дело в конец дня и вернуть его id; по умолчанию своё, вписанное вручную
        """
        payload = {"day": day.isoformat(), "title": title, "source": source}
        payload |= {"notes": notes} if notes else {}
        payload |= {"source_ref": source_ref} if source_ref else {}
        response = await self._send("POST", "/planner/items", json=payload)
        return response.json()["id"]

    async def delete_item(self, item_id: str) -> bool:
        """
        Удалить дело; False, если его нет
        """
        response = await self._send(
            "DELETE", f"/planner/items/{item_id}", expected=(HTTPStatus.NOT_FOUND,)
        )
        return response.status_code != HTTPStatus.NOT_FOUND
