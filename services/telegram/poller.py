"""
Длинный опрос Telegram: получение событий и передача их боту
"""

import asyncio
import contextlib
import logging
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Final, Protocol

from services.common.errors import IntegrationError, IntegrationTimeout, IntegrationUnavailable
from services.common.scheduling import LoopHealth
from services.telegram.bot import BotService
from services.telegram.contracts import (
    BotSettings,
    BotSettingsSource,
    Incoming,
    Journal,
    Updates,
)
from services.telegram.journal import BotJournal, EventKind
from services.telegram.switch import BotSwitch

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
RESTORED: Final = "Связь с Telegram восстановлена"
TURNED_OFF: Final = "Бот выключен на этом компьютере"
# Недоступность, которая обычно проходит сама: например, Credentials ещё запускается
TRANSIENT_ERRORS: Final = (IntegrationUnavailable, IntegrationTimeout)
# Сколько после запуска ждать первой связи, не записывая недоступность в журнал. При
# холодном старте стенда Credentials ждёт Postgres и db-init, а бот — только secrets-init
STARTUP_GRACE: Final = timedelta(minutes=2)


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
        now: Callable[[], datetime] = lambda: datetime.now(UTC),
        switch: BotSwitch | None = None,
    ) -> None:
        """
        Запомнить источник настроек, Bot API, бота, паузы, журнал, часы и выключатель
        """
        self._switch = switch or BotSwitch()
        self._journal = journal or BotJournal()
        self._settings = settings
        self._api = api
        self._bot = bot
        self._retry = retry_seconds
        self._idle = idle_seconds
        self._offset: int | None = None
        self.state = PollerState()
        self._health = LoopHealth(clock=lambda: now().timestamp())
        # Сбой, который последним попал в журнал; None — журнал о сбое не знает
        self._reported: str | None = None
        self._now = now
        self._started_at = now()
        # Был ли хоть один удачный опрос с запуска: до него действует STARTUP_GRACE
        self._connected = False

    async def run(self) -> None:
        """
        Опрашивать до отмены задачи
        """
        while True:
            await self._pause(await self.poll_safely())

    async def _pause(self, delay: float) -> None:
        """
        Подождать до следующего опроса; щелчок выключателя прерывает ожидание
        """
        with contextlib.suppress(TimeoutError):
            async with asyncio.timeout(delay):
                await self._switch.wait(not self._switch.enabled)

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
        if not self._switch.enabled:
            return await self._stay_off()
        try:
            settings = await self._settings.load()
        except IntegrationError as error:
            return self._fail(str(error), transient=isinstance(error, TRANSIENT_ERRORS))
        if settings is None:
            self._fail(NOT_CONFIGURED)
            self.state = PollerState(error=NOT_CONFIGURED)
            self._offset = None
            return self._idle
        try:
            await self._prepare(settings)
            updates = await self._updates(settings.token)
        except IntegrationError as error:
            return self._fail(str(error), transient=isinstance(error, TRANSIENT_ERRORS))
        if updates is None:
            return 0.0
        self.state.polled_at = self._now()
        self._recover()
        for incoming in updates:
            self._offset = incoming.update_id + 1
            try:
                await self._bot.handle(settings, incoming)
            except Exception:
                # Одно неудачное событие не должно останавливать бота
                logger.exception("Бот не обработал событие %s", incoming.update_id)
                self._journal.record(EventKind.ERROR, "Бот не смог ответить на событие")
        return 0.0

    async def _updates(self, token: str) -> list[Incoming] | None:
        """
        Новые события; None — бота выключили, пока Telegram держал запрос

        Прерывается только ожидание: уже полученные события бот обработает до конца.
        """
        request = asyncio.ensure_future(self._api.updates(token, self._offset))
        turned_off = asyncio.ensure_future(self._switch.wait(False))
        try:
            await asyncio.wait((request, turned_off), return_when=asyncio.FIRST_COMPLETED)
            return request.result() if request.done() else None
        finally:
            request.cancel()
            turned_off.cancel()
            await asyncio.gather(request, turned_off, return_exceptions=True)

    async def _stay_off(self) -> float:
        """
        Не опрашивать Telegram; отправка из приложения работает, поэтому настройки читаются

        Обработанные события сначала подтверждаются, иначе их повторил бы другой компьютер.
        """
        token, offset = self.state._token, self._offset
        self._offset = None
        self._reported = None
        self._health.recover()
        if token is not None:
            self.state._token = None
            self._journal.record(EventKind.CONNECTED, TURNED_OFF)
            if offset is not None:
                try:
                    await self._api.confirm(token, offset)
                except IntegrationError as error:
                    logger.warning("Не удалось подтвердить события Telegram: %s", error)
        try:
            configured = await self._settings.load() is not None
        except IntegrationError as error:
            logger.warning("Настройки выключенного бота недоступны: %s", error)
            return self._retry
        self.state = PollerState(
            configured=configured, username=self.state.username if configured else None
        )
        return self._idle

    def _fail(self, error: str, transient: bool = False) -> float:
        """
        Запомнить сбой; в журнал попадает только новый сбой, а не каждый повтор

        Временная недоступность попадает в журнал, только если длится дольше
        TRANSIENT_OUTAGE_SECONDS, а до первой связи после запуска — дольше STARTUP_GRACE:
        при перезапуске стенда бот поднимается раньше Credentials, а Credentials ждёт
        Postgres, и это ожидание — не ошибка.
        """
        self._health.fail()
        self.state.error = error
        if transient and (self._starting() or self._health.healthy or self._health.outage_is_short):
            logger.warning("Временный сбой опроса Telegram: %s", error)
        elif self._reported != error:
            self._journal.record(EventKind.ERROR, error)
            self._reported = error
        return self._retry

    def _starting(self) -> bool:
        """
        Бот ещё ни разу не связался и запущен недавно: зависимости стенда могут подниматься
        """
        return not self._connected and self._now() - self._started_at < STARTUP_GRACE

    def _recover(self) -> None:
        """
        Сбросить сбой после удачного опроса; восстановление пишется, если сбой был в журнале
        """
        if self._reported is not None:
            self._journal.record(EventKind.CONNECTED, RESTORED)
        self._reported = None
        self._health.recover()
        self._connected = True
        self.state.error = None

    async def _prepare(self, settings: BotSettings) -> None:
        """
        При новом токене узнать имя бота, обновить меню и начать offset заново
        """
        if self.state._token == settings.token:
            return
        username = await self._api.username(settings.token)
        await self._api.set_commands(settings.token, self._bot.commands)
        self._offset = None
        self.state = PollerState(configured=True, username=username, _token=settings.token)
        # «Бот подключён» уже говорит, что связь есть: отдельное «восстановлена» не нужно
        self._reported = None
        self._journal.record(EventKind.CONNECTED, f"Бот подключён как @{username}")
