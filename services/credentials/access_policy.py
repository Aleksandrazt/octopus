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
ENV_SET_READERS: Final = frozenset({Service.EXECUTION_WORKER})


@dataclass(frozen=True, slots=True)
class ServiceAccess:
    """
    Определяет сервис по токену и проверяет его разрешение на запись
    """

    tokens: dict[Service, str] = field(repr=False)

    @classmethod
    def from_setting(cls, setting: str) -> Self:
        """
        Разобрать список «сервис:токен» через запятую
        """
        tokens: dict[Service, str] = {}
        for item in filter(None, (part.strip() for part in setting.split(","))):
            name, _, token = item.partition(":")
            if not token:
                raise ValueError("SERVICE_TOKENS должен содержать пары сервис:токен")
            tokens[Service(name)] = token
        return cls(tokens)

    @classmethod
    def from_env(cls) -> Self:
        """
        Загрузить токены сервисов из окружения или файла SERVICE_TOKENS_FILE
        """
        return cls.from_setting(secret_setting("SERVICE_TOKENS"))

    def identify(self, token: str) -> Service | None:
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
    def allows(service: Service, allowed_services: Sequence[str]) -> bool:
        """
        Сообщить, разрешено ли сервису читать значение записи
        """
        return service not in ENV_SET_READERS and service.value in allowed_services

    @staticmethod
    def reads_env_sets(service: Service) -> bool:
        """
        Сообщить, может ли сервис читать и записывать наборы env проектов
        """
        return service in ENV_SET_READERS
