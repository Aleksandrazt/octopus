"""
Здоровье и уход в боте: день ухода, отметка приёма, рецепты и рецепт в план дня
"""

from collections.abc import Callable
from datetime import date
from typing import Final

from services.telegram.care_views import (
    care_day_reply,
    recipe_reply,
    recipes_reply,
    unpack_time,
)
from services.telegram.contracts import Care, Planner, Reply, SectionUnavailableError
from services.telegram.text import short

NO_CARE: Final = "Раздел «Здоровье и уход» не подключён к боту"
NO_PLANNER: Final = "План дня не подключён к боту"
DOSE_GONE: Final = "Этого приёма больше нет в расписании"
RECIPE_GONE: Final = "Этого рецепта больше нет"
PLANNED: Final = "Добавлено в план на сегодня"
ALREADY_PLANNED: Final = "Уже в плане на сегодня"
RECIPE_SOURCE: Final = "recipe"
RECIPE_VERB: Final = "Приготовить"
# Длина названия дела в плане дня
PLAN_TITLE_LIMIT: Final = 200


class CareScreens:
    """
    Показывает день ухода и рецепты, отмечает приёмы и ставит рецепт в план дня
    """

    def __init__(
        self,
        care: Care | None,
        planner: Planner | None,
        today: Callable[[], date],
        tz: str,
    ) -> None:
        """
        Запомнить раздел, план дня, источник сегодняшней даты и пояс пользователя
        """
        self._care = care
        self._planner = planner
        self._today = today
        self._tz = tz

    async def day(self, day: date | None = None) -> Reply:
        """
        День ухода; по умолчанию сегодняшний
        """
        shown = day or self._today()
        return care_day_reply(await self._require().day(shown), shown)

    async def mark(self, medicine_id: str, packed_time: str, taken: bool, day: date) -> str | None:
        """
        Отметить приём; None — отмечено, иначе короткий ответ, почему нельзя
        """
        if not await self._require().mark(medicine_id, day, unpack_time(packed_time), taken):
            return DOSE_GONE
        return None

    async def recipes(self) -> Reply:
        """
        Рецепты кнопками
        """
        return recipes_reply(await self._require().recipes())

    async def recipe(self, recipe_id: str) -> Reply | None:
        """
        Карточка рецепта или None, если его нет
        """
        recipe = await self._require().recipe(recipe_id)
        if recipe is None:
            return None
        return recipe_reply(recipe, self._planner is not None)

    async def plan(self, recipe_id: str) -> str:
        """
        Поставить рецепт делом на сегодня и коротко ответить, что получилось

        Повторное нажатие или повторная доставка нажатия не добавляет второе такое же дело.
        """
        if self._planner is None:
            raise SectionUnavailableError(NO_PLANNER)
        recipe = await self._require().recipe(recipe_id)
        if recipe is None:
            return RECIPE_GONE
        today = self._today()
        if await self._planned(self._planner, today, recipe_id):
            return ALREADY_PLANNED
        title = short(f"{RECIPE_VERB} «{recipe['title']}»", PLAN_TITLE_LIMIT)
        await self._planner.add_item(today, title, source=RECIPE_SOURCE, source_ref=recipe_id)
        return PLANNED

    async def _planned(self, planner: Planner, day: date, recipe_id: str) -> bool:
        """
        Есть ли в плане дня дело из этого рецепта
        """
        plan = await planner.day(day, self._tz)
        return any(
            item.get("source") == RECIPE_SOURCE and item.get("source_ref") == recipe_id
            for item in plan.get("items") or []
        )

    def _require(self) -> Care:
        """
        Раздел или понятный отказ, если его адрес не настроен
        """
        if self._care is None:
            raise SectionUnavailableError(NO_CARE)
        return self._care
