"""
Клиент плана дня: собранный день, отметка, добавление и удаление дел
"""

from datetime import date
from typing import Final

from services.telegram.models import DAY_PLAN, DayPlan
from services.telegram.section_client import SectionClient

MANUAL_SOURCE: Final = "manual"


class HttpPlanner(SectionClient):
    """
    План дня через API сервиса Planner
    """

    service_name = "План дня"

    async def day(self, day: date, tz: str) -> DayPlan:
        """
        Дела, повторения регулярных дел и события календаря на день
        """
        response = await self._send("GET", f"/planner/days/{day.isoformat()}", params={"tz": tz})
        return self._parsed(DAY_PLAN, response)

    async def set_done(self, item_id: str, done: bool) -> bool:
        """
        Отметить дело; повторная отметка тем же значением ничего не меняет
        """
        return await self._exists_after("PATCH", f"/planner/items/{item_id}", json={"done": done})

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
        return await self._created("/planner/items", json=payload)

    async def delete_item(self, item_id: str) -> bool:
        """
        Удалить дело; False, если его нет
        """
        return await self._exists_after("DELETE", f"/planner/items/{item_id}")
