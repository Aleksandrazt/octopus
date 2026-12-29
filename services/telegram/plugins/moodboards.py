"""
Мудборды в боте: папки, картинки папки и новые мудборды из фото
"""

from collections.abc import Mapping, Sequence
from typing import override

from services.telegram.callbacks import Action, Callback, unpack_id
from services.telegram.contracts import Reply
from services.telegram.moodboard_screens import MoodboardScreens
from services.telegram.moodboard_views import unpack_folder, unpack_skip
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
class MoodboardsPlugin(SectionPlugin):
    """
    Папки мудбордов кнопками и картинки альбомами
    """

    key = SectionKey.MOODBOARDS
    menu = MenuEntry("🎨 Мудборды", "moodboards", 75)

    def __init__(self, context: BotContext) -> None:
        """
        Собрать экраны мудбордов
        """
        super().__init__(context)
        self._screens = MoodboardScreens(context.messenger, context.sections.moodboards)

    @override
    def commands(self) -> Sequence[CommandRoute]:
        """
        Папки мудбордов
        """
        return (CommandRoute("moodboards", "Мудборды по папкам и новые из фото", 85, self._all),)

    @override
    def buttons(self) -> Mapping[Action, ButtonRoute]:
        """
        Все папки, картинки папки и отмена добавления
        """
        return {
            Action.MOODBOARDS: ButtonRoute("папки мудбордов", self._show_all),
            Action.MOODBOARD_FOLDER: ButtonRoute("мудборды папки", self._show_folder),
            Action.MOODBOARD_UNDO: ButtonRoute("убрать мудборд", self._undo),
        }

    async def _all(self, request: Request, argument: str) -> Reply:
        """
        Папки мудбордов
        """
        return await self._screens.overview()

    async def _show_all(self, request: Request, callback: Callback) -> None:
        """
        Вернуться ко всем папкам в том же сообщении
        """
        reply = await self._screens.overview()
        await self._context.messenger.edit(request.token, request.incoming.chat, reply)

    async def _show_folder(self, request: Request, callback: Callback) -> str | None:
        """
        Прислать картинки папки
        """
        folder_id, skip = unpack_folder(callback.arg(0)), unpack_skip(callback.arg(1))
        return await self._screens.folder(request.token, request.chat_id, folder_id, skip)

    async def _undo(self, request: Request, callback: Callback) -> str:
        """
        Убрать только что добавленный мудборд и заменить итог ответом
        """
        notice = await self._screens.remove(unpack_id(callback.arg(0)))
        await self._context.messenger.edit(request.token, request.incoming.chat, Reply(notice))
        return notice
