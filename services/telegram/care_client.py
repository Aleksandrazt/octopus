"""
Клиент раздела «Здоровье и уход»: день ухода, отметка приёма и рецепты
"""

from datetime import date, time
from http import HTTPStatus
from typing import Final

from services.telegram.contracts import Place
from services.telegram.models import CARE_DAY, RECIPE, TITLED_LIST, CareDay, Recipe
from services.telegram.section_client import SectionClient

RECIPES_PATH: Final = "/care/recipes"
# Столько рецептов помещается кнопками в одно сообщение
RECIPES_LIMIT: Final = 50


class HttpCare(SectionClient):
    """
    Здоровье и уход через API сервиса Care
    """

    service_name = "Здоровье и уход"

    async def day(self, day: date) -> CareDay:
        """
        Уход за кожей утром и вечером и приёмы лекарств с отметками
        """
        return self._parsed(CARE_DAY, await self._send("GET", f"/care/days/{day.isoformat()}"))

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
        params = {"sort_by": "title", "limit": RECIPES_LIMIT}
        items = await self._items(TITLED_LIST, RECIPES_PATH, params)
        return [Place(item["id_"], item["title"]) for item in items]

    async def recipe(self, recipe_id: str) -> Recipe | None:
        """
        Рецепт с продуктами и шагами или None, если его нет
        """
        return await self._found(RECIPE, f"{RECIPES_PATH}/{recipe_id}")
