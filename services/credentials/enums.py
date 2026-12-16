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
    LINK = "link"

    @property
    def has_value(self) -> bool:
        """
        Хранит ли вид секретное значение; ссылка хранит только название и адрес
        """
        return self is not SecretKind.LINK
