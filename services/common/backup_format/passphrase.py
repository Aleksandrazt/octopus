"""
Пароль шифрования файла: из переменной окружения, её файла или с клавиатуры
"""

import getpass
import sys
from typing import Final

from services.common.config import secret_setting

MIN_PASSPHRASE_LENGTH: Final = 12


class UsageError(Exception):
    """
    Команда запущена без нужных данных: пароля или подтверждения
    """


class WeakPassphraseError(UsageError):
    """
    Пароль нового файла короче допустимого
    """


def require_strong(passphrase: str) -> str:
    """
    Вернуть пароль нового файла, если он не короче минимума
    """
    if len(passphrase) < MIN_PASSPHRASE_LENGTH:
        raise WeakPassphraseError(f"Пароль короче {MIN_PASSPHRASE_LENGTH} символов")
    return passphrase


def read_passphrase(variable: str, *, confirm: bool, prompt: str = "Пароль: ") -> str:
    """
    Пароль из переменной variable (или variable_FILE), а в терминале — с клавиатуры

    confirm означает новый файл: пароль вводится дважды и проверяется его длина.
    """
    passphrase = secret_setting(variable)
    if not passphrase and sys.stdin.isatty():
        passphrase = getpass.getpass(prompt)
        if confirm and getpass.getpass("Повтори пароль: ") != passphrase:
            raise UsageError("Пароли не совпадают")
    if not passphrase:
        raise UsageError(f"Задай {variable} в .env или запусти команду в терминале")
    return require_strong(passphrase) if confirm else passphrase
