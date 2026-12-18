"""
Раздел бота как подключаемый модуль: команды, кнопки и пункт меню объявляет сам раздел
"""

from abc import ABC, abstractmethod
from collections.abc import Awaitable, Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from typing import ClassVar, Final
from zoneinfo import ZoneInfo

from services.telegram.callbacks import Action, Callback
from services.telegram.capture import Destination
from services.telegram.contracts import (
    DestinationHandler,
    Incoming,
    Journal,
    Messenger,
    Reply,
    WatchLinkIssuer,
)
from services.telegram.screens import SectionScreens
from services.telegram.sections import SectionKey, Sections


@dataclass(frozen=True, slots=True)
class Request:
    """
    Событие допущенного пользователя с токеном, которым на него отвечать
    """

    token: str
    incoming: Incoming
    # Адрес сервиса просмотра из настроек бота, пусто — не настроен
    watch_url: str = ""

    @property
    def chat_id(self) -> int:
        """
        Личный чат пользователя
        """
        return self.incoming.chat.chat_id


type CommandHandler = Callable[[Request, str], Awaitable[Reply | None]]
type ButtonHandler = Callable[[Request, Callback], Awaitable[str | None]]


@dataclass(frozen=True, slots=True)
class CommandRoute:
    """
    Команда раздела: имя без «/», описание для меню команд, место в нём и обработчик
    """

    name: str
    description: str
    order: int
    handler: CommandHandler


@dataclass(frozen=True, slots=True)
class ButtonRoute:
    """
    Кнопка раздела: как она называется в журнале и что делает
    """

    label: str
    handler: ButtonHandler


@dataclass(frozen=True, slots=True)
class MenuEntry:
    """
    Кнопка раздела под полем ввода: подпись, команда и место в меню
    """

    label: str
    command: str
    order: int


@dataclass(frozen=True, slots=True)
class TextClaim:
    """
    Сообщение, которое раздел забирает себе мимо быстрой записи: подпись для журнала и ответ
    """

    label: str
    reply: Awaitable[Reply | None]


@dataclass(frozen=True, slots=True)
class BotContext:
    """
    Что бот даёт разделам: отправку, подключённые разделы, время, журнал и общие экраны
    """

    messenger: Messenger
    sections: Sections
    zone: ZoneInfo
    today: Callable[[], date]
    journal: Journal
    links: WatchLinkIssuer | None
    destinations: Mapping[Destination, DestinationHandler]
    screens: SectionScreens


class SectionPlugin(ABC):
    """
    Раздел бота: подключён, если у бота есть клиент его раздела приложения

    Команды и кнопки раздела работают и без подключения: обработчик отвечает понятным
    отказом. В меню и списке команд раздел появляется, только если он подключён.
    """

    key: ClassVar[SectionKey]
    menu: ClassVar[MenuEntry | None] = None

    def __init__(self, context: BotContext) -> None:
        """
        Запомнить то, что бот даёт разделам
        """
        self._context = context

    @property
    def connected(self) -> bool:
        """
        Подключён ли раздел приложения
        """
        return self._context.sections.connected(self.key)

    @abstractmethod
    def commands(self) -> Sequence[CommandRoute]:
        """
        Команды раздела
        """

    def buttons(self) -> Mapping[Action, ButtonRoute]:
        """
        Кнопки раздела под сообщениями
        """
        return {}

    def claim_text(self, request: Request, text: str) -> TextClaim | None:
        """
        Забрать сообщение мимо быстрой записи; None — сообщение не для раздела
        """
        return None

    def today(self) -> date:
        """
        Сегодняшняя дата пользователя
        """
        return self._context.today()


# Разделы бота; раздел подключается объявлением класса с декоратором section_plugin
PLUGINS: Final[list[type[SectionPlugin]]] = []


def section_plugin[P: type[SectionPlugin]](plugin: P) -> P:
    """
    Зарегистрировать раздел бота
    """
    PLUGINS.append(plugin)
    return plugin
