"""
Планы в боте: проекты и сервисы «Осьминога» с кнопками добавления пункта
"""

from collections.abc import Mapping, Sequence
from typing import override

from services.telegram.callbacks import Action, Callback, unpack_place
from services.telegram.contracts import Reply
from services.telegram.plugins.base import (
    ButtonRoute,
    CommandRoute,
    MenuEntry,
    Request,
    SectionPlugin,
    section_plugin,
)
from services.telegram.sections import SectionKey


@section_plugin
class RoadmapPlugin(SectionPlugin):
    """
    Планы командного центра и проектов
    """

    key = SectionKey.ROADMAP
    menu = MenuEntry("🧭 Планы", "plans", 60)

    @override
    def commands(self) -> Sequence[CommandRoute]:
        """
        Проекты и сервисы с планами
        """
        return (CommandRoute("plans", "Планы развития и проекты", 70, self._plans),)

    @override
    def buttons(self) -> Mapping[Action, ButtonRoute]:
        """
        Все планы и части одного проекта
        """
        return {
            Action.PLANS: ButtonRoute("все планы", self._show_plans),
            Action.PROJECT: ButtonRoute("проект", self._show_project),
        }

    async def _plans(self, request: Request, argument: str) -> Reply:
        """
        Проекты и сервисы с кнопками добавления пункта
        """
        return await self._context.screens.plans()

    async def _show_plans(self, request: Request, callback: Callback) -> None:
        """
        Вернуться ко всем планам в том же сообщении
        """
        reply = await self._context.screens.plans()
        await self._context.messenger.edit(request.token, request.incoming.chat, reply)

    async def _show_project(self, request: Request, callback: Callback) -> None:
        """
        Показать части проекта в том же сообщении
        """
        reply = await self._context.screens.project(unpack_place(callback.arg(0)))
        await self._context.messenger.edit(request.token, request.incoming.chat, reply)
