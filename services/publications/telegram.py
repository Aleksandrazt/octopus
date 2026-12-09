"""
Адаптер Telegram на клиентском API: отложенные сообщения от имени аккаунта

Bot API не умеет планировать сообщения, поэтому используется MTProto через Telethon.
Очередь хранит сам Telegram, запланированные посты видны в приложении.
"""

import asyncio
import logging
from collections.abc import AsyncIterator, Sequence
from contextlib import asynccontextmanager
from dataclasses import dataclass
from datetime import datetime
from http import HTTPStatus
from pathlib import Path
from typing import Final, Protocol

from telethon import TelegramClient, errors
from telethon.sessions import StringSession
from telethon.tl.functions.messages import DeleteScheduledMessagesRequest
from telethon.tl.types import Channel, PeerChannel

from services.common.errors import IntegrationError
from services.common.secrets import SecretSource
from services.publications.enums import ParseMode

logger = logging.getLogger(__name__)

API_HASH_SECRET: Final = "publications.telegram_api_hash"
SESSION_SECRET: Final = "publications.telegram_session"
SECRET_VARIABLES: Final = {
    API_HASH_SECRET: "TELEGRAM_API_HASH",
    SESSION_SECRET: "TELEGRAM_SESSION",
}
TELETHON_PARSE_MODES: Final = {ParseMode.HTML: "html", ParseMode.MARKDOWN: "md"}


class TelegramError(IntegrationError):
    """
    Telegram отклонил запрос или недоступен
    """


class TelegramNotConfiguredError(TelegramError):
    """
    Аккаунт Telegram не подключён
    """

    def __init__(self, reason: str) -> None:
        """
        Сообщить, чего не хватает для подключения
        """
        super().__init__(HTTPStatus.SERVICE_UNAVAILABLE, reason)


@dataclass(frozen=True, slots=True)
class TelegramChannel:
    """
    Канал, в который аккаунт может публиковать
    """

    id: int
    title: str
    username: str | None


class TelegramPublisher(Protocol):
    """
    Операции с отложенными сообщениями канала
    """

    async def channels(self) -> list[TelegramChannel]:
        """
        Возвращает каналы с правом публикации
        """
        ...

    async def schedule_text(
        self, channel_id: int, text: str, parse_mode: ParseMode, at: datetime
    ) -> int:
        """
        Планирует текст и возвращает идентификатор отложенного сообщения
        """
        ...

    async def schedule_album(
        self, channel_id: int, files: Sequence[Path], at: datetime
    ) -> list[int]:
        """
        Планирует альбом иллюстраций и возвращает идентификаторы сообщений
        """
        ...

    async def cancel(self, channel_id: int, message_ids: Sequence[int]) -> None:
        """
        Удаляет отложенные сообщения
        """
        ...


def can_post(entity: object) -> bool:
    """
    Сообщить, может ли аккаунт публиковать в канал
    """
    if not isinstance(entity, Channel) or not entity.broadcast:
        return False
    rights = entity.admin_rights
    return bool(entity.creator or (rights and rights.post_messages))


class TelethonPublisher:
    """
    Публикует через Telethon; клиент создаётся при первом обращении

    Сессия и api_hash читаются из источника секретов, поэтому после входа
    через telegram_login сервис подхватывает аккаунт без перезапуска.
    """

    def __init__(self, api_id: int | None, secrets: SecretSource, timeout: float) -> None:
        """
        Запомнить api_id приложения, источник секретов и бюджет запроса
        """
        self._api_id = api_id
        self._secrets = secrets
        self._timeout = timeout
        self._client: TelegramClient | None = None
        self._lock = asyncio.Lock()

    async def _connect(self) -> TelegramClient:
        """
        Подключить клиент по сохранённой сессии или сообщить, чего не хватает
        """
        api_hash = await self._secrets.get(API_HASH_SECRET)
        session = await self._secrets.get(SESSION_SECRET)
        if self._api_id is None or not api_hash:
            raise TelegramNotConfiguredError("Не заданы TELEGRAM_API_ID и api_hash приложения")
        if not session:
            raise TelegramNotConfiguredError(
                "Аккаунт не подключён: выполни python -m services.publications.telegram_login"
            )
        client = TelegramClient(StringSession(session), self._api_id, api_hash)
        await client.connect()
        if not await client.is_user_authorized():
            await client.disconnect()
            raise TelegramNotConfiguredError("Сессия Telegram недействительна, войди заново")
        return client

    @asynccontextmanager
    async def _session(self) -> AsyncIterator[TelegramClient]:
        """
        Выдать подключённый клиент и перевести ошибки Telegram в ошибки модуля
        """
        async with self._lock:
            if self._client is None or not self._client.is_connected():
                self._client = await self._connect()
            client = self._client
        try:
            async with asyncio.timeout(self._timeout):
                yield client
        except TimeoutError:
            raise TelegramError(
                HTTPStatus.GATEWAY_TIMEOUT, "Истекло время ожидания Telegram"
            ) from None
        except (errors.AuthKeyError, errors.UnauthorizedError):
            await self.close()
            raise TelegramNotConfiguredError("Сессия Telegram отозвана, войди заново") from None
        except errors.RPCError as exc:
            logger.warning("Telegram отклонил запрос: %s", exc.__class__.__name__)
            raise TelegramError(
                HTTPStatus.BAD_GATEWAY, f"Telegram отклонил запрос: {exc.message}"
            ) from None
        except ConnectionError:
            await self.close()
            raise TelegramError(HTTPStatus.SERVICE_UNAVAILABLE, "Telegram недоступен") from None

    async def _channel(self, client: TelegramClient, channel_id: int) -> object:
        """
        Найти канал по id; при пустом кеше сессии загрузить список диалогов
        """
        try:
            return await client.get_input_entity(PeerChannel(channel_id))
        except ValueError:
            await client.get_dialogs()
            return await client.get_input_entity(PeerChannel(channel_id))

    async def channels(self) -> list[TelegramChannel]:
        """
        Вернуть каналы, где аккаунт — владелец или администратор с правом публикации
        """
        async with self._session() as client:
            return [
                TelegramChannel(dialog.entity.id, dialog.entity.title, dialog.entity.username)
                async for dialog in client.iter_dialogs()
                if can_post(dialog.entity)
            ]

    async def schedule_text(
        self, channel_id: int, text: str, parse_mode: ParseMode, at: datetime
    ) -> int:
        """
        Поставить текст в отложенные сообщения канала
        """
        async with self._session() as client:
            message = await client.send_message(
                await self._channel(client, channel_id),
                text,
                parse_mode=TELETHON_PARSE_MODES[parse_mode],
                schedule=at,
            )
            return message.id

    async def schedule_album(
        self, channel_id: int, files: Sequence[Path], at: datetime
    ) -> list[int]:
        """
        Поставить иллюстрации одним альбомом в отложенные сообщения канала
        """
        async with self._session() as client:
            sent = await client.send_file(
                await self._channel(client, channel_id), list(files), schedule=at
            )
            messages = sent if isinstance(sent, list) else [sent]
            return [message.id for message in messages]

    async def cancel(self, channel_id: int, message_ids: Sequence[int]) -> None:
        """
        Удалить отложенные сообщения канала
        """
        if not message_ids:
            return
        async with self._session() as client:
            peer = await self._channel(client, channel_id)
            await client(DeleteScheduledMessagesRequest(peer=peer, id=list(message_ids)))

    async def close(self) -> None:
        """
        Отключить клиент при остановке сервиса или после ошибки сессии
        """
        if self._client is not None:
            client, self._client = self._client, None
            await client.disconnect()
