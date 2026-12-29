"""
Кнопка бота с действием и аргументами
"""

from services.telegram.callbacks import Action, Callback
from services.telegram.contracts import Button
from services.telegram.text import short


def button(text: str, action: Action, *args: str) -> Button:
    """
    Кнопка с действием
    """
    return Button(short(text), Callback(action, args).pack())
