"""
Покупки в боте: планируемые покупки и кнопка новой покупки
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
class WishlistPlugin(SectionPlugin):
    """
    Планируемые покупки
    """

    key = SectionKey.WISHLIST
    menu = MenuEntry("🛒 Покупки", "buy", 40)

    @override
    def commands(self) -> Sequence[CommandRoute]:
        """
        Список покупок
        """
        return (CommandRoute("buy", "Покупки", 50, self._purchases),)

    async def _purchases(self, request: Request, argument: str) -> Reply:
        """
        Планируемые покупки и кнопка добавления
        """
        return await self._context.screens.purchases()
