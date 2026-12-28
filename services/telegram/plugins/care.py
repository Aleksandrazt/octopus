"""
Здоровье и уход в боте: день ухода с отметками приёмов, рецепты и назначения врача
"""

from collections.abc import Mapping, Sequence
from typing import Final, override

from services.telegram.callbacks import Action, Callback, unpack_day, unpack_id
from services.telegram.capture import Destination
from services.telegram.care_screens import RECIPE_GONE, CareScreens
from services.telegram.contracts import Reply
from services.telegram.plugins.base import (
    BotContext,
    ButtonRoute,
    CommandRoute,
    MenuEntry,
    Request,
    SectionPlugin,
    section_plugin,
)
from services.telegram.sections import SectionKey

TAKEN: Final = "Выпито"
UNMARKED: Final = "Отметка снята"


@section_plugin
class CarePlugin(SectionPlugin):
    """
    Уход за кожей, лекарства, рецепты и назначения врача
    """

    key = SectionKey.CARE
    menu = MenuEntry("🌿 Уход", "care", 80)

    def __init__(self, context: BotContext) -> None:
        """
        Собрать экраны ухода; рецепт ставится делом в план дня
        """
        super().__init__(context)
        sections = context.sections
        self._screens = CareScreens(
            context.messenger,
            sections.care,
            sections.planner,
            context.today,
            context.zone.key,
            Destination.PRESCRIPTION in context.destinations,
        )

    @override
    def commands(self) -> Sequence[CommandRoute]:
        """
        День ухода, назначения врача и рецепты
        """
        return (
            CommandRoute("care", "Уход за кожей и лекарства на сегодня с отметками", 90, self._day),
            CommandRoute(
                "prescriptions",
                "Назначения врача: как лечиться и фото бумажки",
                95,
                self._prescriptions,
            ),
            CommandRoute(
                "recipes", "Рецепты: продукты, шаги и «В план на сегодня»", 100, self._recipes
            ),
        )

    @override
    def buttons(self) -> Mapping[Action, ButtonRoute]:
        """
        Дни ухода, отметка приёма, рецепты и назначения врача
        """
        return {
            Action.CARE: ButtonRoute("день ухода", self._show_day),
            Action.DOSE: ButtonRoute("отметка приёма", self._mark_dose),
            Action.RECIPES: ButtonRoute("рецепты", self._show_recipes),
            Action.RECIPE: ButtonRoute("рецепт", self._show_recipe),
            Action.RECIPE_PLAN: ButtonRoute("рецепт в план дня", self._plan_recipe),
            Action.PRESCRIPTIONS: ButtonRoute("назначения врача", self._show_prescriptions),
            Action.PRESCRIPTION: ButtonRoute("назначение врача", self._show_prescription),
        }

    async def _day(self, request: Request, argument: str) -> Reply:
        """
        Уход за кожей и приёмы лекарств на сегодня с кнопками отметки
        """
        return await self._screens.day()

    async def _recipes(self, request: Request, argument: str) -> Reply:
        """
        Рецепты кнопками
        """
        return await self._screens.recipes()

    async def _prescriptions(self, request: Request, argument: str) -> Reply:
        """
        Назначения врача кнопками
        """
        return await self._screens.prescriptions()

    async def _show_prescriptions(self, request: Request, callback: Callback) -> None:
        """
        Прислать назначения врача кнопками
        """
        reply = await self._screens.prescriptions()
        await self._context.messenger.send(request.token, request.chat_id, reply)

    async def _show_prescription(self, request: Request, callback: Callback) -> str | None:
        """
        Прислать назначение с фотографиями
        """
        prescription_id = unpack_id(callback.arg(0))
        return await self._screens.open_prescription(
            request.token, request.chat_id, prescription_id
        )

    async def _show_day(self, request: Request, callback: Callback) -> None:
        """
        Показать другой день ухода в том же сообщении
        """
        reply = await self._screens.day(unpack_day(callback.arg(0)))
        await self._context.messenger.edit(request.token, request.incoming.chat, reply)

    async def _mark_dose(self, request: Request, callback: Callback) -> str | None:
        """
        Отметить приём и перерисовать день; кнопка хранит нужное значение, а не «переключить»
        """
        medicine_id, taken = unpack_id(callback.arg(0)), callback.arg(2) == "1"
        day = unpack_day(callback.arg(3))
        refused = await self._screens.mark(medicine_id, callback.arg(1), taken, day)
        if refused is not None:
            return refused
        reply = await self._screens.day(day)
        await self._context.messenger.edit(request.token, request.incoming.chat, reply)
        return TAKEN if taken else UNMARKED

    async def _show_recipes(self, request: Request, callback: Callback) -> None:
        """
        Прислать рецепты кнопками
        """
        reply = await self._screens.recipes()
        await self._context.messenger.send(request.token, request.chat_id, reply)

    async def _show_recipe(self, request: Request, callback: Callback) -> str | None:
        """
        Прислать карточку рецепта
        """
        reply = await self._screens.recipe(unpack_id(callback.arg(0)))
        if reply is None:
            return RECIPE_GONE
        await self._context.messenger.send(request.token, request.chat_id, reply)
        return None

    async def _plan_recipe(self, request: Request, callback: Callback) -> str:
        """
        Поставить рецепт делом на сегодня
        """
        return await self._screens.plan(unpack_id(callback.arg(0)))
