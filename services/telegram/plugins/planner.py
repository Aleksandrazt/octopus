"""
План дня в боте: сегодня, завтра, новое дело, листание дней и отметка дел
"""

from collections.abc import Mapping, Sequence
from datetime import date, timedelta
from typing import Final, override

from services.telegram.callbacks import Action, Callback, unpack_day, unpack_id
from services.telegram.contracts import Planner, Reply
from services.telegram.plugins.base import (
    ButtonRoute,
    CommandRoute,
    MenuEntry,
    Request,
    SectionPlugin,
    section_plugin,
)
from services.telegram.sections import SectionKey, require
from services.telegram.views import day_reply

TITLE_LIMIT: Final = 200
ADD_HINT: Final = "Напиши дело после команды: /add Купить хлеб"
PLAN_ITEM_GONE: Final = "Этого дела больше нет"


@section_plugin
class PlannerPlugin(SectionPlugin):
    """
    План дня с кнопками отметки дел и переходом на соседние дни
    """

    key = SectionKey.PLANNER
    menu = MenuEntry("📅 План дня", "today", 10)

    @override
    def commands(self) -> Sequence[CommandRoute]:
        """
        Сегодня, завтра и новое дело
        """
        return (
            CommandRoute("today", "План на сегодня", 10, self._today),
            CommandRoute("tomorrow", "План на завтра", 20, self._tomorrow),
            CommandRoute("add", "Дело на сегодня: /add текст", 130, self._add),
        )

    @override
    def buttons(self) -> Mapping[Action, ButtonRoute]:
        """
        Листание дней и отметка дела
        """
        return {
            Action.DAY: ButtonRoute("день", self._show_day),
            Action.DONE: ButtonRoute("отметка дела", self._toggle_done),
        }

    async def _today(self, request: Request, argument: str) -> Reply:
        """
        План на сегодня
        """
        return await self._day(self.today())

    async def _tomorrow(self, request: Request, argument: str) -> Reply:
        """
        План на завтра
        """
        return await self._day(self.today() + timedelta(days=1))

    async def _add(self, request: Request, argument: str) -> Reply:
        """
        Добавить дело на сегодня и показать обновлённый день
        """
        title = argument[:TITLE_LIMIT].strip()
        if not title:
            return Reply(ADD_HINT)
        day = self.today()
        await self._planner().add_item(day, title)
        return await self._day(day)

    async def _show_day(self, request: Request, callback: Callback) -> None:
        """
        Показать другой день в том же сообщении
        """
        reply = await self._day(unpack_day(callback.arg(0)))
        await self._context.messenger.edit(request.token, request.incoming.chat, reply)

    async def _toggle_done(self, request: Request, callback: Callback) -> str | None:
        """
        Отметить дело и перерисовать день; кнопка хранит нужное значение, а не «переключить»
        """
        item_id, done, day = unpack_id(callback.arg(0)), callback.arg(1) == "1", callback.arg(2)
        if not await self._planner().set_done(item_id, done):
            return PLAN_ITEM_GONE
        await self._show_day(request, Callback(Action.DAY, (day,)))
        return "Сделано" if done else "Возвращено в план"

    async def _day(self, day: date) -> Reply:
        """
        Собранный план дня в виде сообщения
        """
        zone = self._context.zone
        plan = await self._planner().day(day, zone.key)
        return self._context.screens.with_day_add(day_reply(plan, day, zone), day)

    def _planner(self) -> Planner:
        """
        План дня или понятный отказ
        """
        return require(self._context.sections.planner, SectionKey.PLANNER)
