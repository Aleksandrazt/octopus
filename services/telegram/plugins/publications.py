"""
Публикации в боте: заготовки и публикации в работе и карточка публикации
"""

from collections.abc import Mapping, Sequence
from typing import override

from services.telegram.callbacks import Action, Callback, unpack_id
from services.telegram.capture import Destination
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
from services.telegram.publication_screens import POST_GONE, PublicationScreens
from services.telegram.sections import SectionKey


@section_plugin
class PublicationsPlugin(SectionPlugin):
    """
    Заготовки постов с картинками и цитатами
    """

    key = SectionKey.PUBLICATIONS
    menu = MenuEntry("✍️ Публикации", "posts", 90)

    def __init__(self, context: BotContext) -> None:
        """
        Собрать экраны публикаций; заготовку можно создать, если пост есть в быстрой записи
        """
        super().__init__(context)
        self._screens = PublicationScreens(
            context.sections.publications, Destination.POST in context.destinations
        )

    @override
    def commands(self) -> Sequence[CommandRoute]:
        """
        Публикации в работе
        """
        return (
            CommandRoute("posts", "Публикации: картинки и цитаты к заготовкам", 110, self._recent),
        )

    @override
    def buttons(self) -> Mapping[Action, ButtonRoute]:
        """
        Список и карточка публикации
        """
        return {
            Action.POSTS: ButtonRoute("публикации", self._show_list),
            Action.POST: ButtonRoute("публикация", self._show_card),
        }

    async def _recent(self, request: Request, argument: str) -> Reply:
        """
        Заготовки и публикации в работе кнопками
        """
        return await self._screens.recent()

    async def _show_list(self, request: Request, callback: Callback) -> None:
        """
        Прислать список публикаций
        """
        reply = await self._screens.recent()
        await self._context.messenger.send(request.token, request.chat_id, reply)

    async def _show_card(self, request: Request, callback: Callback) -> str | None:
        """
        Прислать карточку публикации с кнопками картинки и цитаты
        """
        reply = await self._screens.card(unpack_id(callback.arg(0)))
        if reply is None:
            return POST_GONE
        await self._context.messenger.send(request.token, request.chat_id, reply)
        return None
