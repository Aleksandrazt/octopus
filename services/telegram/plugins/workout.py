"""
Тренировка в боте: список упражнений по кнопке «🏋 Зал» и подходы сообщениями
"""

from collections.abc import Awaitable, Sequence
from typing import override

from services.telegram.contracts import Reply
from services.telegram.plugins.base import (
    BotContext,
    CommandRoute,
    MenuEntry,
    Request,
    SectionPlugin,
    TextClaim,
    section_plugin,
)
from services.telegram.sections import SectionKey, require
from services.telegram.workout import WorkoutLog, parse_numbers, workout_text


@section_plugin
class WorkoutPlugin(SectionPlugin):
    """
    Подходы тренировки собираются в запись «Спорт» за сегодня
    """

    key = SectionKey.WORKOUT
    menu = MenuEntry("🏋 Зал", "gym", 100)

    def __init__(self, context: BotContext) -> None:
        """
        Начать журнал тренировок, если дневник подключён
        """
        super().__init__(context)
        diary = context.sections.workout
        self._log = WorkoutLog(diary) if diary is not None else None

    @override
    def commands(self) -> Sequence[CommandRoute]:
        """
        Тренировка
        """
        return (
            CommandRoute(
                "gym",
                "Тренировка: список упражнений, дальше номер и «вес повторы подходы»",
                120,
                self._gym,
            ),
        )

    @override
    def claim_text(self, request: Request, text: str) -> TextClaim | None:
        """
        Подход тренировки: «зал жим 40×10» или, пока идёт тренировка, номер упражнения
        и числа «вес повторы подходы»
        """
        if self._log is None:
            return None
        line = workout_text(text)
        if line is None and not (
            self._log.active(request.chat_id) and parse_numbers(text) is not None
        ):
            return None
        return TextClaim("Подход тренировки", self._take(self._log, request.chat_id, text, line))

    async def _gym(self, request: Request, argument: str) -> Reply:
        """
        Записать подход тренировки или показать тренировку за сегодня
        """
        log = require(self._log, self.key)
        if argument:
            return await log.add(self.today(), argument)
        return await log.start(request.chat_id, self.today())

    def _take(
        self, log: WorkoutLog, chat_id: int, text: str, line: str | None
    ) -> Awaitable[Reply | None]:
        """
        Подход одной строкой, числа к выбранному упражнению или, после одного «зал», список
        """
        day = self.today()
        if line:
            return log.add(day, line)
        if line is None:
            return log.numbers(chat_id, day, text)
        return log.start(chat_id, day)
