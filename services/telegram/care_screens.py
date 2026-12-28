"""
Здоровье и уход в боте: день ухода, отметка приёма, рецепты, рецепт в план дня и назначения
"""

import io
from collections.abc import Callable
from datetime import date
from typing import Final

from services.telegram.care_views import (
    PRESCRIPTIONS_LIMIT,
    care_day_reply,
    prescription_reply,
    prescriptions_reply,
    recipe_reply,
    recipes_reply,
    unpack_time,
)
from services.telegram.contracts import Care, Messenger, Photo, Planner, Reply, Upload
from services.telegram.files import upload_name
from services.telegram.sections import SectionKey, require
from services.telegram.text import short

DOSE_GONE: Final = "Этого приёма больше нет в расписании"
RECIPE_GONE: Final = "Этого рецепта больше нет"
PRESCRIPTION_GONE: Final = "Этого назначения больше нет"
# Картинку тяжелее Bot API не принимает как фото, её можно отправить только файлом
PHOTO_LIMIT: Final = 10 * 1024 * 1024
PLANNED: Final = "Добавлено в план на сегодня"
ALREADY_PLANNED: Final = "Уже в плане на сегодня"
RECIPE_SOURCE: Final = "recipe"
RECIPE_VERB: Final = "Приготовить"
# Длина названия дела в плане дня
PLAN_TITLE_LIMIT: Final = 200


class CareScreens:
    """
    Показывает день ухода, рецепты и назначения, отмечает приёмы и ставит рецепт в план дня
    """

    def __init__(
        self,
        messenger: Messenger,
        care: Care | None,
        planner: Planner | None,
        today: Callable[[], date],
        tz: str,
        can_add: bool,
    ) -> None:
        """
        Запомнить отправку, раздел, план дня, источник сегодняшней даты, пояс пользователя и
        можно ли добавлять назначения из бота
        """
        self._messenger = messenger
        self._can_add = can_add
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
        planner = require(self._planner, SectionKey.PLANNER)
        recipe = await self._require().recipe(recipe_id)
        if recipe is None:
            return RECIPE_GONE
        today = self._today()
        if await self._planned(planner, today, recipe_id):
            return ALREADY_PLANNED
        title = short(f"{RECIPE_VERB} «{recipe['title']}»", PLAN_TITLE_LIMIT)
        await planner.add_item(today, title, source=RECIPE_SOURCE, source_ref=recipe_id)
        return PLANNED

    async def prescriptions(self) -> Reply:
        """
        Назначения врача кнопками, свежие сверху
        """
        found = await self._require().prescriptions(PRESCRIPTIONS_LIMIT)
        return prescriptions_reply(found, self._can_add)

    async def open_prescription(self, token: str, chat_id: int, prescription_id: str) -> str | None:
        """
        Прислать назначение и его фотографии; если его нет — короткий ответ

        Текст уходит первым: он виден, даже если фотографии прислать не получилось.
        """
        care = self._require()
        prescription = await care.prescription(prescription_id)
        if prescription is None:
            return PRESCRIPTION_GONE
        await self._messenger.send(token, chat_id, prescription_reply(prescription))
        images = [
            await care.prescription_image(image["id_"])
            for image in prescription.get("images") or ()
        ]
        if photos := [Photo(*image) for image in images if len(image[0]) <= PHOTO_LIMIT]:
            await self._messenger.send_photos(token, chat_id, photos)
        for content, content_type in images:
            if len(content) > PHOTO_LIMIT:
                upload = Upload(io.BytesIO(content), upload_name(content_type), content_type)
                await self._messenger.send_file(token, chat_id, upload)
        return None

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
        return require(self._care, SectionKey.CARE)
