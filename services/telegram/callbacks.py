"""
Данные кнопок бота: действие и аргументы в пределах 64 байт Telegram
"""

from base64 import urlsafe_b64decode, urlsafe_b64encode
from dataclasses import dataclass
from datetime import date
from enum import StrEnum
from typing import Final, Self
from uuid import UUID

SEPARATOR: Final = ":"
DAY_FORMAT: Final = "%Y%m%d"
CALLBACK_LIMIT: Final = 64
# Метка места-ключа в кнопке, например сервиса планов, в отличие от сжатого UUID
KEY_MARK: Final = "~"
# Метка проекта целиком, в отличие от UUID его части: «@» и UUID проекта
PROJECT_MARK: Final = "@"


class Action(StrEnum):
    """
    Что делает кнопка
    """

    DAY = "d"
    DONE = "t"
    TRACKER = "tl"
    ITEM = "i"
    PROGRESS = "p"
    QUOTES = "q"
    FRAMES = "f"
    MEDIA = "m"
    LISTEN = "lp"
    HEARD = "lh"
    CHAPTERS = "lc"
    NOTE = "n"
    NOTES = "nl"
    NOTE_DAY = "nd"
    NOTE_KIND = "nk"
    NOTE_POST = "np"
    SORT = "ns"
    MOVE = "nm"
    PLACE = "nr"
    PLACES = "ni"
    UNDO = "u"
    ASK = "a"
    CANCEL = "x"
    PHOTO_DIARY = "pd"
    PHOTO_MUSEUM = "pm"
    PHOTO_PRESCRIPTION = "pc"
    ARTWORK = "w"
    ARTWORK_RANDOM = "wr"
    ARTWORK_HALLS = "wh"
    ARTWORK_HANG = "wg"
    PHOTO_MOODBOARD = "pb"
    MOODBOARDS = "bl"
    MOODBOARD_FOLDER = "bo"
    MOODBOARD_SAVE = "bs"
    MOODBOARD_UNDO = "bu"
    CARE = "cd"
    DOSE = "cm"
    RECIPES = "cl"
    RECIPE = "co"
    RECIPE_PLAN = "cp"
    PRESCRIPTIONS = "cr"
    PRESCRIPTION = "cv"
    POSTS = "ul"
    POST = "uo"
    PLANS = "rl"
    PROJECT = "rp"


class CallbackError(ValueError):
    """
    Кнопка с непонятными данными: старая версия бота или подделка
    """


def pack_id(value: str | UUID) -> str:
    """
    UUID в 22 символа вместо 36: в кнопку помещаются два идентификатора
    """
    raw = (value if isinstance(value, UUID) else UUID(value)).bytes
    return urlsafe_b64encode(raw).decode().rstrip("=")


def unpack_id(value: str) -> str:
    """
    UUID из сжатой записи
    """
    try:
        return str(UUID(bytes=urlsafe_b64decode(value + "==")))
    except ValueError as error:
        raise CallbackError("Неверный идентификатор") from error


def pack_place(value: str) -> str:
    """
    Место внутри раздела для кнопки: UUID сжимается, проект и ключ сервиса идут с меткой
    """
    if value.startswith(PROJECT_MARK):
        return f"{PROJECT_MARK}{pack_id(value[len(PROJECT_MARK) :])}"
    try:
        return pack_id(value)
    except ValueError:
        return f"{KEY_MARK}{value}"


def unpack_place(value: str) -> str:
    """
    Место из кнопки: ключ сервиса, проект или UUID
    """
    if value.startswith(PROJECT_MARK):
        return f"{PROJECT_MARK}{unpack_id(value[len(PROJECT_MARK) :])}"
    if value.startswith(KEY_MARK) and len(value) > len(KEY_MARK):
        return value[len(KEY_MARK) :]
    return unpack_id(value)


def pack_day(day: date) -> str:
    """
    Дата без разделителей
    """
    return day.strftime(DAY_FORMAT)


def unpack_day(value: str) -> date:
    """
    Дата из кнопки
    """
    try:
        return date(int(value[:4]), int(value[4:6]), int(value[6:8]))
    except ValueError as error:
        raise CallbackError("Неверная дата") from error


@dataclass(frozen=True, slots=True)
class Callback:
    """
    Действие кнопки и его аргументы
    """

    action: Action
    args: tuple[str, ...] = ()

    def pack(self) -> str:
        """
        Строка для callback_data
        """
        data = SEPARATOR.join((self.action.value, *self.args))
        if len(data.encode()) > CALLBACK_LIMIT:
            raise CallbackError("Данные кнопки длиннее 64 байт")
        return data

    @classmethod
    def parse(cls, data: str) -> Self:
        """
        Разобрать callback_data
        """
        action, *args = data.split(SEPARATOR)
        try:
            return cls(Action(action), tuple(args))
        except ValueError as error:
            raise CallbackError("Неизвестная кнопка") from error

    def arg(self, index: int) -> str:
        """
        Аргумент по номеру; нехватка аргументов — непонятная кнопка
        """
        try:
            return self.args[index]
        except IndexError as error:
            raise CallbackError("Кнопке не хватает данных") from error
