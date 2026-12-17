"""
Длинный опрос Telegram: получение событий и передача их боту
"""

import asyncio
import logging
from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Final, Protocol

from services.common.errors import IntegrationError
from services.telegram.bot import COMMANDS, BotService
from services.telegram.contracts import BotSettings, BotSettingsSource, Journal, Updates
from services.telegram.journal import BotJournal, EventKind

logger = logging.getLogger(__name__)

# Пауза после сбоя Telegram или Credentials, чтобы не крутить цикл вхолостую
RETRY_SECONDS: Final = 5.0
# Как часто проверять, не появились ли токен и пользователи в Credentials
IDLE_SECONDS: Final = 30.0
NOT_CONFIGURED: Final = (
    "Бот не настроен: добавь в учётные данные токен бота и id пользователя Telegram "
    "и разреши их сервису telegram"
)
UNEXPECTED_ERROR: Final = "Непредвиденная ошибка опроса Telegram, повторю через несколько секунд"


class BotSetup(Updates, Protocol):
    """
    Bot API для опроса и начальной настройки бота
    """

    async def set_commands(self, token: str, commands: Mapping[str, str]) -> None:
        """
        Заменить меню команд
        """
        ...

    async def username(self, token: str) -> str | None:
        """
        Имя бота
        """
        ...


@dataclass(slots=True)
class PollerState:
    """
    Что сейчас с ботом: настроен ли, имя, последний успешный опрос и последняя ошибка
    """

    configured: bool = False
    username: str | None = None
    polled_at: datetime | None = None
    error: str | None = None
    # Токен, для которого уже настроено меню; сам токен наружу не выдаётся
    _token: str | None = field(default=None, repr=False)


class BotPoller:
    """
    Опрашивает Telegram и отдаёт каждое событие боту по порядку

    Offset подтверждает Telegram обработанные события. Он хранится в памяти: после
    перезапуска Telegram вернёт неподтверждённые события ещё раз, поэтому действия
    кнопок записывают значение, а не прибавку.
    """

    def __init__(
        self,
        settings: BotSettingsSource,
        api: BotSetup,
        bot: BotService,
        retry_seconds: float = RETRY_SECONDS,
        idle_seconds: float = IDLE_SECONDS,
        journal: Journal | None = None,
    ) -> None:
        """
        Запомнить источник настроек, Bot API, бота, паузы и журнал
        """
        self._journal = journal or BotJournal()
        self._settings = settings
        self._api = api
        self._bot = bot
        self._retry = retry_seconds
        self._idle = idle_seconds
        self._offset: int | None = None
        self.state = PollerState()

    async def run(self) -> None:
        """
        Опрашивать до отмены задачи
        """
        while True:
            await asyncio.sleep(await self.poll_safely())

    async def poll_safely(self) -> float:
        """
        Опрос, который не останавливает бота: непредвиденный сбой ждёт повтора

        Без этого странный ответ Telegram или Credentials завершил бы фоновую задачу,
        и бот молчал бы до перезапуска сервиса. Отмена задачи сюда не попадает.
        """
        try:
            return await self.poll_once()
        except Exception:
            logger.exception("Опрос Telegram не удался")
            return self._fail(UNEXPECTED_ERROR)

    async def poll_once(self) -> float:
        """
        Один опрос; возвращает паузу до следующего
        """
        try:
            settings = await self._settings.load()
        except IntegrationError as error:
            return self._fail(str(error))
        if settings is None:
            self._fail(NOT_CONFIGURED)
            self.state = PollerState(error=NOT_CONFIGURED)
            self._offset = None
            return self._idle
        try:
            await self._prepare(settings)
            updates = await self._api.updates(settings.token, self._offset)
        except IntegrationError as error:
            return self._fail(str(error))
        self.state.polled_at = datetime.now(UTC)
        if self.state.error is not None:
            self._journal.record(EventKind.CONNECTED, "Связь с Telegram восстановлена")
        self.state.error = None
        for incoming in updates:
            self._offset = incoming.update_id + 1
            try:
                await self._bot.handle(settings, incoming)
            except Exception:
                # Одно неудачное событие не должно останавливать бота
                logger.exception("Бот не обработал событие %s", incoming.update_id)
                self._journal.record(EventKind.ERROR, "Бот не смог ответить на событие")
        return 0.0

    def _fail(self, error: str) -> float:
        """
        Запомнить сбой; в журнал попадает только новый сбой, а не каждый повтор
        """
        if self.state.error != error:
            self._journal.record(EventKind.ERROR, error)
        self.state.error = error
        return self._retry

    async def _prepare(self, settings: BotSettings) -> None:
        """
        При новом токене узнать имя бота, обновить меню и начать offset заново
        """
        if self.state._token == settings.token:
            return
        username = await self._api.username(settings.token)
        await self._api.set_commands(settings.token, COMMANDS)
        self._offset = None
        self.state = PollerState(configured=True, username=username, _token=settings.token)
        self._journal.record(EventKind.CONNECTED, f"Бот подключён как @{username}")
