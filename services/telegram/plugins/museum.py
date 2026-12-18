"""
Личный музей в боте: работа дня, другая работа, карточка работы и развеска по залам
"""

from collections.abc import Mapping, Sequence
from typing import override

from services.telegram.callbacks import Action, Callback, unpack_id
from services.telegram.capture import Destination
from services.telegram.museum_screens import MuseumScreens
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


@section_plugin
class MuseumPlugin(SectionPlugin):
    """
    Работы личного музея картинкой с подписью и кнопками
    """

    key = SectionKey.MUSEUM
    menu = MenuEntry("🖼 Музей", "museum", 70)

    def __init__(self, context: BotContext) -> None:
        """
        Собрать экраны музея; добавлять работы можно, если музей есть в быстрой записи
        """
        super().__init__(context)
        self._screens = MuseumScreens(
            context.messenger,
            context.sections.museum,
            context.today,
            Destination.ARTWORK in context.destinations,
        )

    @override
    def commands(self) -> Sequence[CommandRoute]:
        """
        Работа дня
        """
        return (CommandRoute("museum", "Личный музей: работа дня и новая работа", 80, self._daily),)

    @override
    def buttons(self) -> Mapping[Action, ButtonRoute]:
        """
        Карточка работы, другая работа, выбор зала и развеска
        """
        return {
            Action.ARTWORK: ButtonRoute("работа музея", self._show),
            Action.ARTWORK_RANDOM: ButtonRoute("другая работа", self._another),
            Action.ARTWORK_HALLS: ButtonRoute("выбор зала", self._halls),
            Action.ARTWORK_HANG: ButtonRoute("работа в зал", self._hang),
        }

    async def _daily(self, request: Request, argument: str) -> None:
        """
        Работа дня картинкой с кнопками «Другая работа», «В зал» и «Работа»
        """
        await self._screens.daily(request.token, request.chat_id)

    async def _show(self, request: Request, callback: Callback) -> str | None:
        """
        Прислать карточку работы
        """
        work_id = unpack_id(callback.arg(0))
        return await self._screens.open(request.token, request.chat_id, work_id)

    async def _another(self, request: Request, callback: Callback) -> None:
        """
        Прислать случайную работу вместо показанной
        """
        await self._screens.another(request.token, request.chat_id, unpack_id(callback.arg(0)))

    async def _halls(self, request: Request, callback: Callback) -> str | None:
        """
        Предложить залы для работы
        """
        work_id = unpack_id(callback.arg(0))
        return await self._screens.halls(request.token, request.chat_id, work_id)

    async def _hang(self, request: Request, callback: Callback) -> str:
        """
        Повесить работу в выбранный зал
        """
        work_id, hall_id = unpack_id(callback.arg(0)), unpack_id(callback.arg(1))
        return await self._screens.hang(request.token, request.incoming.chat, work_id, hall_id)
