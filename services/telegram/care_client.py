"""
Клиент раздела «Здоровье и уход»: день ухода, отметка приёма и рецепты
"""

from collections.abc import Mapping
from datetime import date, time
from http import HTTPStatus
from typing import Any, Final

from services.common.service_client import ServiceClient
from services.telegram.contracts import Place, SectionUnavailableError

RECIPES_PATH: Final = "/care/recipes"
# Столько рецептов помещается кнопками в одно сообщение
RECIPES_LIMIT: Final = 50


class HttpCare(ServiceClient):
    """
    Здоровье и уход через API сервиса Care
    """

    service_name = "Здоровье и уход"
    unavailable_error = SectionUnavailableError

    async def day(self, day: date) -> Mapping[str, Any]:
        """
        Уход за кожей утром и вечером и приёмы лекарств с отметками
        """
        body = (await self._send("GET", f"/care/days/{day.isoformat()}")).json()
        if not isinstance(body, dict):
            raise SectionUnavailableError(f"{self.service_name} прислал непонятный ответ")
        return body

    async def mark(self, medicine_id: str, day: date, dose_time: time, taken: bool) -> bool:
        """
        Отметить приём выпитым или снять отметку; False, если лекарства или приёма больше нет
        """
        response = await self._send(
            "PUT",
            f"/care/medicines/{medicine_id}/intakes",
            json={"day": day.isoformat(), "time": dose_time.isoformat(), "taken": taken},
            expected=(HTTPStatus.NOT_FOUND, HTTPStatus.UNPROCESSABLE_ENTITY),
        )
        return response.status_code == HTTPStatus.OK

    async def recipes(self) -> list[Place]:
        """
        Рецепты по алфавиту
        """
        response = await self._send(
            "GET", RECIPES_PATH, params={"sort_by": "title", "limit": RECIPES_LIMIT}
        )
        items = response.json().get("items")
        if not isinstance(items, list):
            raise SectionUnavailableError(f"{self.service_name} прислал непонятный ответ")
        return [Place(str(item["id_"]), item["title"]) for item in items]

    async def recipe(self, recipe_id: str) -> Mapping[str, Any] | None:
        """
        Рецепт с продуктами и шагами или None, если его нет
        """
        response = await self._send(
            "GET", f"{RECIPES_PATH}/{recipe_id}", expected=(HTTPStatus.NOT_FOUND,)
        )
        return None if response.status_code == HTTPStatus.NOT_FOUND else response.json()
