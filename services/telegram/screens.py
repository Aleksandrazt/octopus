"""
Экраны разделов бота с кнопками «Добавить»: трекер, покупки, дневник, планы развития
и кнопки добавления для плана дня и заметок
"""

from collections.abc import Callable, Mapping
from datetime import date
from typing import Final

from services.telegram.callbacks import pack_day
from services.telegram.capture import Destination
from services.telegram.contracts import Button, DestinationHandler, Reply
from services.telegram.pending import Target
from services.telegram.section_views import (
    ask_button,
    ask_rows,
    diary_reply,
    plans_reply,
    project_reply,
    purchases_reply,
    with_rows,
)
from services.telegram.sections import SectionKey, Sections, require
from services.telegram.views import tracker_reply

LIST_LIMIT: Final = 10
PROJECT_TITLE: Final = "Проект"
NOTE_BUTTON: Final = "➕ 📝 Заметка"
DAY_BUTTON: Final = "➕ Дело на этот день"
# Что добавляется кнопками из трекера и заметок
TRACKER_ADDS: Final = (
    Destination.MOVIE,
    Destination.SERIES,
    Destination.ANIME,
    Destination.CARTOON,
    Destination.BOOK,
    Destination.AUDIOBOOK,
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
        sections: Sections,
    ) -> None:
        """
        Запомнить разделы быстрой записи, сегодняшнюю дату и подключённые разделы
        """
        self._destinations = destinations
        self._today = today
        self._sections = sections

    async def tracker(self) -> Reply:
        """
        Что сейчас читаю, слушаю, смотрю и играю, с кнопками «➕ Фильм», «➕ Книга» и другими
        """
        tracker = require(self._sections.tracker, SectionKey.TRACKER)
        reply = tracker_reply(await tracker.in_progress(), self._today())
        return with_rows(reply, self.ask_rows(TRACKER_ADDS))

    async def purchases(self) -> Reply:
        """
        Планируемые покупки и кнопка добавления
        """
        wishlist = require(self._sections.wishlist, SectionKey.WISHLIST)
        reply = purchases_reply(await wishlist.planned(LIST_LIMIT))
        return with_rows(reply, self.ask_rows((Destination.PURCHASE,)))

    async def diary(self) -> Reply:
        """
        Последние записи дневника и кнопка новой записи
        """
        diary = require(self._sections.diary, SectionKey.DIARY)
        reply = diary_reply(await diary.recent(LIST_LIMIT))
        return with_rows(reply, self.ask_rows((Destination.DIARY,)))

    async def plans(self) -> Reply:
        """
        Проекты и сервисы с кнопками добавления пункта
        """
        roadmap = require(self._sections.roadmap, SectionKey.ROADMAP)
        return plans_reply(await roadmap.places())

    async def project(self, place_id: str) -> Reply:
        """
        Части проекта с кнопками добавления пункта; удалённый проект — отказ клиента
        """
        roadmap = require(self._sections.roadmap, SectionKey.ROADMAP)
        parts = await roadmap.places(place_id)
        titles = {place.place_id: place.title for place in await roadmap.places()}
        return project_reply(titles.get(place_id, PROJECT_TITLE), parts)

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
