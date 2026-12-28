"""
Клиент раздела «Здоровье и уход»: день ухода, отметка приёма, рецепты и назначения врача
"""

from collections.abc import Mapping
from datetime import date, time
from http import HTTPStatus
from typing import Any, Final

from services.telegram.contracts import Place
from services.telegram.files import DEFAULT_TYPE, upload_name
from services.telegram.models import (
    CARE_DAY,
    PRESCRIPTION,
    PRESCRIPTIONS,
    RECIPE,
    TITLED_LIST,
    CareDay,
    Prescription,
    Recipe,
)
from services.telegram.section_client import SectionClient

RECIPES_PATH: Final = "/care/recipes"
PRESCRIPTIONS_PATH: Final = "/care/prescriptions"
UPLOAD_SECONDS: Final = 60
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

    async def prescriptions(self, limit: int) -> list[Prescription]:
        """
        Последние назначения врача по дате приёма, свежие сверху
        """
        params = {"sort_by": "issued_on", "direction": "desc", "limit": limit}
        return await self._items(PRESCRIPTIONS, PRESCRIPTIONS_PATH, params)

    async def prescription(self, prescription_id: str) -> Prescription | None:
        """
        Назначение с фотографиями или None, если его нет
        """
        return await self._found(PRESCRIPTION, f"{PRESCRIPTIONS_PATH}/{prescription_id}")

    async def add_prescription(self, fields: Mapping[str, Any]) -> str:
        """
        Добавить назначение и вернуть его id
        """
        return await self._created(PRESCRIPTIONS_PATH, json=dict(fields))

    async def add_prescription_image(
        self, prescription_id: str, content: bytes, content_type: str
    ) -> bool:
        """
        Добавить фотографию в конец назначения; False, если назначения нет
        """
        return await self._exists_after(
            "POST",
            f"{PRESCRIPTIONS_PATH}/{prescription_id}/images",
            files={"file": (upload_name(content_type), content, content_type)},
            timeout=UPLOAD_SECONDS,
        )

    async def prescription_image(self, image_id: str) -> tuple[bytes, str]:
        """
        Содержимое фотографии и её тип
        """
        response = await self._send("GET", f"/care/prescription-images/{image_id}/content")
        return response.content, response.headers.get("content-type", DEFAULT_TYPE)

    async def delete_prescription(self, prescription_id: str) -> bool:
        """
        Удалить назначение; повторное удаление сообщает, что его уже нет
        """
        return await self._bulk_delete(PRESCRIPTIONS_PATH, prescription_id)
