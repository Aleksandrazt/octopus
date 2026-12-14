"""
Перечисления хранилища учётных данных
"""

from enum import StrEnum


class SecretKind(StrEnum):
    """
    Вид конфиденциальной записи
    """

    PASSWORD = "password"
    API_KEY = "api_key"
    TOKEN = "token"
    SESSION = "session"
    NOTE = "note"
    WEBHOOK = "webhook"
    SERVER = "server"
    CUSTOM = "custom"
