"""
Заметки в боте: последние, поиск, цели, карточка заметки и её отметки
"""

from collections.abc import Mapping, Sequence
from typing import Any, Final, override

from services.telegram.callbacks import Action, Callback, CallbackError, unpack_id
from services.telegram.contracts import Notes, Reply
from services.telegram.notes_views import goals_reply, note_reply, notes_reply
from services.telegram.plugins.base import (
    ButtonRoute,
    CommandRoute,
    MenuEntry,
    Request,
    SectionPlugin,
    section_plugin,
)
from services.telegram.sections import SectionKey, require

NOTES_LIST_LIMIT: Final = 10
SEARCH_LIMIT: Final = 200
FIND_HINT: Final = "Напиши, что искать: /find осьминог"
NOTE_GONE: Final = "Этой заметки больше нет"
POST_DRAFTED: Final = "Заготовка поста готова в разделе «Публикации»"
NOTE_KIND_CHANGED: Final[Mapping[str, str]] = {
    "note": "Теперь это заметка",
    "idea": "Теперь это идея",
    "goal": "Теперь это цель",
}


@section_plugin
class NotesPlugin(SectionPlugin):
    """
    Заметки, идеи и цели
    """

    key = SectionKey.NOTES
    menu = MenuEntry("📝 Заметки", "notes", 30)

    @override
    def commands(self) -> Sequence[CommandRoute]:
        """
        Последние заметки, поиск и цели
        """
        return (
            CommandRoute("notes", "Заметки, идеи и цели", 40, self._recent),
            CommandRoute("find", "Найти заметку: /find слово", 140, self._find),
            CommandRoute("goals", "Активные цели с прогрессом шагов", 150, self._goals),
        )

    @override
    def buttons(self) -> Mapping[Action, ButtonRoute]:
        """
        Карточка заметки, список и отметки записи
        """
        return {
            Action.NOTE: ButtonRoute("заметка", self._show_note),
            Action.NOTES: ButtonRoute("последние заметки", self._show_recent),
            Action.NOTE_DAY: ButtonRoute("заметка в план дня", self._set_day_plan),
            Action.NOTE_KIND: ButtonRoute("вид заметки", self._set_kind),
            Action.NOTE_POST: ButtonRoute("заготовка поста", self._draft_post),
        }

    async def _recent(self, request: Request, argument: str) -> Reply:
        """
        Последние изменённые заметки
        """
        notes = await self._notes().recent(NOTES_LIST_LIMIT)
        reply = notes_reply("Последние заметки", notes, "Заметок пока нет: просто напиши мне.")
        return self._context.screens.with_notes_add(reply)

    async def _find(self, request: Request, argument: str) -> Reply:
        """
        Заметки, найденные по словам, началу слова или тексту шагов
        """
        query = argument[:SEARCH_LIMIT].strip()
        if not query:
            return Reply(FIND_HINT)
        notes = await self._notes().search(query, NOTES_LIST_LIMIT)
        return notes_reply(f"Найдено: {query}", notes, "Ничего не нашлось.")

    async def _goals(self, request: Request, argument: str) -> Reply:
        """
        Активные цели с прогрессом шагов
        """
        reply = goals_reply(await self._notes().goals(NOTES_LIST_LIMIT))
        return self._context.screens.with_goal_add(reply)

    async def _show_note(self, request: Request, callback: Callback) -> str | None:
        """
        Открыть карточку заметки в том же сообщении
        """
        note = await self._notes().note(unpack_id(callback.arg(0)))
        if note is None:
            return NOTE_GONE
        await self._context.messenger.edit(request.token, request.incoming.chat, note_reply(note))
        return None

    async def _show_recent(self, request: Request, callback: Callback) -> None:
        """
        Вернуться к последним заметкам в том же сообщении
        """
        reply = await self._recent(request, "")
        await self._context.messenger.edit(request.token, request.incoming.chat, reply)

    async def _set_day_plan(self, request: Request, callback: Callback) -> str | None:
        """
        Поставить или снять отметку «в план дня»; кнопка хранит значение, а не «переключить»
        """
        day_plan = callback.arg(1) == "1"
        notice = "Будет в подсказках плана дня" if day_plan else "Убрано из подсказок плана дня"
        return await self._change(request, callback, {"day_plan": day_plan}, notice)

    async def _set_kind(self, request: Request, callback: Callback) -> str | None:
        """
        Сделать запись заметкой, идеей или целью
        """
        kind = callback.arg(1)
        if kind not in NOTE_KIND_CHANGED:
            raise CallbackError("Неизвестный вид заметки")
        return await self._change(request, callback, {"kind": kind}, NOTE_KIND_CHANGED[kind])

    async def _draft_post(self, request: Request, callback: Callback) -> str | None:
        """
        Создать заготовку поста из записи; повторное нажатие не создаёт вторую
        """
        if not await self._notes().draft_post(unpack_id(callback.arg(0))):
            return NOTE_GONE
        await self._show_note(request, callback)
        return POST_DRAFTED

    async def _change(
        self, request: Request, callback: Callback, fields: Mapping[str, Any], notice: str
    ) -> str | None:
        """
        Изменить запись и перерисовать карточку
        """
        if not await self._notes().update(unpack_id(callback.arg(0)), fields):
            return NOTE_GONE
        await self._show_note(request, callback)
        return notice

    def _notes(self) -> Notes:
        """
        Заметки или понятный отказ
        """
        return require(self._context.sections.notes, SectionKey.NOTES)
