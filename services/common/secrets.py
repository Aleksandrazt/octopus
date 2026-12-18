"""
Получение секретов сервисом-потребителем
"""

import os
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from http import HTTPStatus
from typing import Final, Protocol

import httpx

from services.common.errors import (
    IntegrationNotConfigured,
    IntegrationRejected,
    IntegrationTimeout,
    IntegrationUnavailable,
    transport_errors,
)

BEARER: Final = "Bearer"


class SecretSourceUnavailable(IntegrationUnavailable):
    """
    Источник секретов не ответил: следующий источник цепочки ещё может помочь
    """


class SecretSourceTimeout(IntegrationTimeout):
    """
    Источник секретов не ответил вовремя: следующий источник цепочки ещё может помочь
    """


SOURCE_FAILURES: Final = (SecretSourceUnavailable, SecretSourceTimeout)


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
        try:
            with transport_errors(
                unavailable="Credentials недоступен", timeout="Истекло время ожидания Credentials"
            ):
                response = await self.client.get(
                    f"{self.base_url.rstrip('/')}/internal/secrets/{key}",
                    headers={"Authorization": f"{BEARER} {self.token}"},
                )
        except IntegrationTimeout as error:
            raise SecretSourceTimeout(str(error)) from None
        except IntegrationUnavailable as error:
            raise SecretSourceUnavailable(str(error)) from None
        if response.status_code == HTTPStatus.NOT_FOUND:
            return None
        if response.status_code in (HTTPStatus.UNAUTHORIZED, HTTPStatus.FORBIDDEN):
            raise IntegrationNotConfigured(f"Credentials не выдал секрет {key}")
        if response.is_error:
            raise IntegrationRejected("Credentials вернул ошибку")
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

    Недоступный источник пропускается: значение берётся из следующего, а если его
    нет нигде, сообщается недоступность, а не отсутствие настройки.
    """

    sources: Sequence[SecretSource]

    async def get(self, key: str) -> str | None:
        """
        Вернуть значение из первого источника, где секрет настроен
        """
        unavailable: SecretSourceUnavailable | SecretSourceTimeout | None = None
        for source in self.sources:
            try:
                value = await source.get(key)
            except SOURCE_FAILURES as error:
                unavailable = unavailable or error
                continue
            if value is not None:
                return value
        if unavailable is not None:
            raise unavailable
        return None
