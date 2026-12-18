"""
Экраны разделов бота с кнопками «Добавить»: трекер, покупки, дневник, планы развития
и кнопки добавления для плана дня и заметок
"""

from collections.abc import Callable, Mapping
from datetime import date
from typing import Final

from services.telegram.callbacks import pack_day
from services.telegram.capture import Destination
from services.telegram.contracts import (
    Button,
    DestinationHandler,
    Diary,
    Reply,
    Roadmap,
    SectionUnavailableError,
    Tracker,
    Wishlist,
)
from services.telegram.pending import Target
from services.telegram.section_views import (
    ask_button,
    ask_rows,
    diary_reply,
    plans_reply,
    purchases_reply,
    with_rows,
)
from services.telegram.views import tracker_reply

LIST_LIMIT: Final = 10
NO_TRACKER: Final = "Трекер не подключён к боту"
NO_WISHLIST: Final = "Покупки не подключены к боту"
NO_DIARY: Final = "Дневник не подключён к боту"
NO_ROADMAP: Final = "Планы развития не подключены к боту"
NOTE_BUTTON: Final = "➕ 📝 Заметка"
DAY_BUTTON: Final = "➕ Дело на этот день"
# Что добавляется кнопками из трекера и заметок
TRACKER_ADDS: Final = (
    Destination.MOVIE,
    Destination.SERIES,
    Destination.ANIME,
    Destination.CARTOON,
    Destination.BOOK,
    Destination.GAME,
)
NOTES_ADDS: Final = (Destination.IDEA, Destination.GOAL)


class SectionScreens:
    """
    Собирает экраны разделов и кнопки «Добавить» только для подключённых разделов
    """

    def __init__(
        self,
        destinations: Mapping[Destination, DestinationHandler],
        today: Callable[[], date],
        tracker: Tracker | None = None,
        wishlist: Wishlist | None = None,
        diary: Diary | None = None,
        roadmap: Roadmap | None = None,
    ) -> None:
        """
        Запомнить разделы быстрой записи, сегодняшнюю дату и клиенты разделов
        """
        self._destinations = destinations
        self._today = today
        self._tracker = tracker
        self._wishlist = wishlist
        self._diary = diary
        self._roadmap = roadmap

    async def tracker(self) -> Reply:
        """
        Что сейчас читаю, смотрю и играю, с кнопками «➕ Фильм», «➕ Книга» и другими
        """
        if self._tracker is None:
            raise SectionUnavailableError(NO_TRACKER)
        reply = tracker_reply(await self._tracker.in_progress(), self._today())
        return with_rows(reply, self.ask_rows(TRACKER_ADDS))

    async def purchases(self) -> Reply:
        """
        Планируемые покупки и кнопка добавления
        """
        if self._wishlist is None:
            raise SectionUnavailableError(NO_WISHLIST)
        reply = purchases_reply(await self._wishlist.planned(LIST_LIMIT))
        return with_rows(reply, self.ask_rows((Destination.PURCHASE,)))

    async def diary(self) -> Reply:
        """
        Последние записи дневника и кнопка новой записи
        """
        if self._diary is None:
            raise SectionUnavailableError(NO_DIARY)
        reply = diary_reply(await self._diary.recent(LIST_LIMIT))
        return with_rows(reply, self.ask_rows((Destination.DIARY,)))

    async def plans(self) -> Reply:
        """
        Разделы планов развития с кнопками добавления пункта
        """
        if self._roadmap is None:
            raise SectionUnavailableError(NO_ROADMAP)
        return plans_reply(await self._roadmap.places())

    def with_day_add(self, reply: Reply, day: date) -> Reply:
        """
        План дня с кнопкой «➕ Дело на этот день», если план дня подключён
        """
        if Destination.DAY not in self._destinations:
            return reply
        return with_rows(reply, [[ask_button(DAY_BUTTON, Destination.DAY.value, pack_day(day))]])

    def with_notes_add(self, reply: Reply) -> Reply:
        """
        Заметки с кнопками «➕ Заметка», «➕ Идея» и «➕ Цель»
        """
        note = [ask_button(NOTE_BUTTON, Target.NOTE.value)]
        return with_rows(reply, ask_rows(note + self.ask_buttons(NOTES_ADDS)))

    def with_goal_add(self, reply: Reply) -> Reply:
        """
        Цели с кнопкой «➕ Цель»
        """
        return with_rows(reply, self.ask_rows((Destination.GOAL,)))

    def ask_buttons(self, keys: tuple[Destination, ...]) -> list[Button]:
        """
        Кнопки «Добавить» для подключённых разделов из списка
        """
        return [
            ask_button(f"➕ {self._destinations[key].label}", key.value)
            for key in keys
            if key in self._destinations
        ]

    def ask_rows(self, keys: tuple[Destination, ...]) -> list[list[Button]]:
        """
        Кнопки «Добавить» рядами
        """
        return ask_rows(self.ask_buttons(keys))
