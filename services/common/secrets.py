"""
Получение секретов сервисом-потребителем
"""

import os
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from http import HTTPStatus
from typing import Final, Protocol

import httpx

from services.common.errors import IntegrationError, transport_errors

BEARER: Final = "Bearer"


class SecretSource(Protocol):
    """
    Источник секрета по машинному ключу
    """

    async def get(self, key: str) -> str | None:
        """
        Возвращает значение или None, если секрет не настроен
        """
        ...


@dataclass(frozen=True, slots=True)
class CredentialsSecrets:
    """
    Читает секреты из Credentials по токену сервиса

    Значение запрашивается при каждом обращении, поэтому замена секрета
    подхватывается без перезапуска потребителя.
    """

    client: httpx.AsyncClient
    base_url: str
    token: str = field(repr=False)

    async def get(self, key: str) -> str | None:
        """
        Запросить значение; отсутствие записи означает, что секрет не настроен
        """
        record = await self.record(key)
        return record.value if record is not None else None

    async def record(self, key: str) -> "ServiceRecord | None":
        """
        Запросить значение вместе с логином и открытыми полями записи
        """
        if not self.base_url or not self.token:
            return None
        with transport_errors(
            unavailable="Credentials недоступен", timeout="Истекло время ожидания Credentials"
        ):
            response = await self.client.get(
                f"{self.base_url.rstrip('/')}/internal/secrets/{key}",
                headers={"Authorization": f"{BEARER} {self.token}"},
            )
        if response.status_code == HTTPStatus.NOT_FOUND:
            return None
        if response.status_code in (HTTPStatus.UNAUTHORIZED, HTTPStatus.FORBIDDEN):
            raise IntegrationError(
                HTTPStatus.SERVICE_UNAVAILABLE, f"Credentials не выдал секрет {key}"
            )
        if response.is_error:
            raise IntegrationError(HTTPStatus.BAD_GATEWAY, "Credentials вернул ошибку")
        body = response.json()
        return ServiceRecord(
            value=body["value"], username=body.get("username"), fields=body.get("fields", {})
        )


@dataclass(frozen=True, slots=True)
class ServiceRecord:
    """
    Запись Credentials, выданная сервису: значение, логин и открытые поля
    """

    value: str = field(repr=False)
    username: str | None = None
    fields: Mapping[str, str] = field(default_factory=dict)


@dataclass(frozen=True, slots=True)
class EnvSecrets:
    """
    Читает секреты начальной настройки из переменных окружения
    """

    variables: Mapping[str, str]

    async def get(self, key: str) -> str | None:
        """
        Вернуть значение переменной, сопоставленной ключу
        """
        variable = self.variables.get(key)
        return (os.environ.get(variable) or None) if variable else None


@dataclass(frozen=True, slots=True)
class ChainedSecrets:
    """
    Опрашивает источники по порядку и возвращает первое найденное значение
    """

    sources: Sequence[SecretSource]

    async def get(self, key: str) -> str | None:
        """
        Вернуть значение из первого источника, где секрет настроен
        """
        for source in self.sources:
            if (value := await source.get(key)) is not None:
                return value
        return None
