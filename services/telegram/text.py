"""
Текст сообщений бота: экранирование HTML и ограничения длины Telegram
"""

from html import escape
from typing import Final

MESSAGE_LIMIT: Final = 4096
CAPTION_LIMIT: Final = 1024
BUTTON_TEXT_LIMIT: Final = 60
ELLIPSIS: Final = "…"


def fit(text: str, limit: int) -> str:
    """
    Обрезать текст до лимита Telegram с многоточием

    Обрезка не должна рвать HTML-тег или сущность, поэтому режется по последнему
    переводу строки до лимита, если он есть.
    """
    if len(text) <= limit:
        return text
    cut = text[: limit - len(ELLIPSIS)]
    line_end = cut.rfind("\n")
    return (cut[:line_end] if line_end > 0 else cut) + ELLIPSIS


def html(text: object) -> str:
    """
    Значение, безопасное для разметки HTML Telegram
    """
    return escape(str(text), quote=False)


def bold(text: object) -> str:
    """
    Жирный текст
    """
    return f"<b>{html(text)}</b>"


def short(text: str, limit: int = BUTTON_TEXT_LIMIT) -> str:
    """
    Короткая подпись кнопки
    """
    return text if len(text) <= limit else text[: limit - len(ELLIPSIS)] + ELLIPSIS
