"""
Планы развития в боте: сервисы с кнопками добавления пункта
"""

from collections.abc import Sequence
from typing import override

from services.telegram.contracts import Reply
from services.telegram.plugins.base import (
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
    Планы развития командного центра
    """

    key = SectionKey.ROADMAP
    menu = MenuEntry("🧭 Планы", "plans", 60)

    @override
    def commands(self) -> Sequence[CommandRoute]:
        """
        Сервисы с планами
        """
        return (CommandRoute("plans", "Планы развития", 70, self._plans),)

    async def _plans(self, request: Request, argument: str) -> Reply:
        """
        Разделы планов развития с кнопками добавления пункта
        """
        return await self._context.screens.plans()
