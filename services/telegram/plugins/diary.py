"""
Дневник в боте: последние записи и кнопка новой записи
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
class DiaryPlugin(SectionPlugin):
    """
    Последние записи дневника
    """

    key = SectionKey.DIARY
    menu = MenuEntry("📔 Дневник", "diary", 50)

    @override
    def commands(self) -> Sequence[CommandRoute]:
        """
        Последние записи
        """
        return (CommandRoute("diary", "Дневник", 60, self._recent),)

    async def _recent(self, request: Request, argument: str) -> Reply:
        """
        Последние записи дневника и кнопка новой записи
        """
        return await self._context.screens.diary()
