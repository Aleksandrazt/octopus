"""
Правила выдачи значений сервисам-потребителям
"""

import hmac
from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Final, Self

from services.common.config import secret_setting
from services.common.constant.enums import Service

# Сервисы с узким доступом: только наборы env проектов, обычные записи им не выдаются
ENV_SET_READERS: Final = frozenset({Service.EXECUTION_WORKER.value})
# Gateway передаёт запросы пользователя: ему открыты пользовательские маршруты, а не /internal
GATEWAY_SERVICE: Final = "gateway"
# Эти сервисы не получают значения записей через /internal/secrets
NO_SERVICE_VALUES: Final = ENV_SET_READERS | {GATEWAY_SERVICE}


@dataclass(frozen=True, slots=True)
class ServiceAccess:
    """
    Определяет сервис по токену и проверяет его разрешение на запись

    Имя сервиса хранится строкой из SERVICE_TOKENS: новый потребитель подключается
    записью в списке токенов, без правки общего перечисления сервисов.
    """

    tokens: dict[str, str] = field(repr=False)

    @classmethod
    def from_setting(cls, setting: str) -> Self:
        """
        Разобрать список «сервис:токен» через запятую
        """
        tokens: dict[str, str] = {}
        for item in filter(None, (part.strip() for part in setting.split(","))):
            name, _, token = item.partition(":")
            if not name or not token:
                raise ValueError("SERVICE_TOKENS должен содержать пары сервис:токен")
            tokens[name] = token
        return cls(tokens)

    @classmethod
    def from_env(cls) -> Self:
        """
        Загрузить токены сервисов из окружения или файла SERVICE_TOKENS_FILE
        """
        return cls.from_setting(secret_setting("SERVICE_TOKENS"))

    def identify(self, token: str) -> str | None:
        """
        Найти сервис по токену, сравнивая значения за постоянное время
        """
        matches = [
            service
            for service, expected in self.tokens.items()
            if hmac.compare_digest(expected.encode(), token.encode())
        ]
        return matches[0] if matches else None

    @staticmethod
    def allows(service: str, allowed_services: Sequence[str]) -> bool:
        """
        Сообщить, разрешено ли сервису читать значение записи
        """
        return service not in NO_SERVICE_VALUES and service in allowed_services

    @staticmethod
    def reads_env_sets(service: str) -> bool:
        """
        Сообщить, может ли сервис читать и записывать наборы env проектов
        """
        return service in ENV_SET_READERS

    @staticmethod
    def is_gateway(service: str) -> bool:
        """
        Сообщить, что запрос пришёл от Gateway, то есть от пользователя
        """
        return service == GATEWAY_SERVICE
