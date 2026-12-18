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


class AccessAction(StrEnum):
    """
    Вид обращения к открытому значению в журнале выдачи
    """

    REVEAL = "reveal"
    EXPORT = "export"
    ENCRYPTED_EXPORT = "encrypted_export"
    SERVICE_VALUE = "service_value"
    ENV_SET_REVEAL = "env_set_reveal"
    ENV_SET_ISSUE = "env_set_issue"


class AccessOutcome(StrEnum):
    """
    Итог обращения: значение выдано или в выдаче отказано
    """

    GRANTED = "granted"
    DENIED = "denied"
