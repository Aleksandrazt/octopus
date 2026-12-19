"""
Получение секретов сервисом-потребителем
"""

import os
from collections.abc import Awaitable, Callable, Mapping, Sequence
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


class SecretRecords(SecretSource, Protocol):
    """
    Источник секрета, который отдаёт и запись целиком: значение, логин и открытые поля
    """

    async def record(self, key: str) -> "ServiceRecord | None":
        """
        Возвращает запись или None, если секрет не настроен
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
        if response.is_server_error:
            # Например, Credentials перезапускается вместе с Postgres: это недоступность,
            # и цепочка источников возьмёт значение из окружения
            raise SecretSourceUnavailable("Credentials временно не отвечает")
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

    variables сопоставляет машинному ключу переменную со значением, usernames — переменную
    с логином записи, например APPLE_ID для пароля приложения iCloud.
    """

    variables: Mapping[str, str]
    usernames: Mapping[str, str] = field(default_factory=dict)

    async def get(self, key: str) -> str | None:
        """
        Вернуть значение переменной, сопоставленной ключу
        """
        record = await self.record(key)
        return record.value if record is not None else None

    async def record(self, key: str) -> ServiceRecord | None:
        """
        Запись из переменных окружения; без значения записи нет
        """
        value = _env_value(self.variables.get(key))
        if value is None:
            return None
        return ServiceRecord(value=value, username=_env_value(self.usernames.get(key)))


def _env_value(variable: str | None) -> str | None:
    """
    Значение переменной окружения; пустая или не заданная переменная даёт None
    """
    return (os.environ.get(variable) or None) if variable else None


@dataclass(frozen=True, slots=True)
class ChainedSecrets:
    """
    Опрашивает источники по порядку и возвращает первое найденное значение

    Недоступный источник пропускается: значение берётся из следующего, а если его
    нет нигде, сообщается недоступность, а не отсутствие настройки.
    """

    sources: Sequence[SecretRecords]

    async def get(self, key: str) -> str | None:
        """
        Вернуть значение из первого источника, где секрет настроен
        """
        return await self._first(lambda source: source.get(key))

    async def record(self, key: str) -> ServiceRecord | None:
        """
        Вернуть запись из первого источника, где секрет настроен
        """
        return await self._first(lambda source: source.record(key))

    async def _first[T](self, fetch: Callable[[SecretRecords], Awaitable[T | None]]) -> T | None:
        """
        Первый найденный результат; недоступность сообщается, только если его нет нигде
        """
        unavailable: SecretSourceUnavailable | SecretSourceTimeout | None = None
        for source in self.sources:
            try:
                found = await fetch(source)
            except SOURCE_FAILURES as error:
                unavailable = unavailable or error
                continue
            if found is not None:
                return found
        if unavailable is not None:
            raise unavailable
        return None


def credentials_or_env(
    client: httpx.AsyncClient, base_url: str, token: str, environment: EnvSecrets
) -> SecretRecords:
    """
    Секреты из Credentials с запасными значениями окружения

    Credentials удобен, но не обязателен: без адреса или токена сервис читает только
    переменные окружения, а если Credentials не отвечает или записи в нём нет — берёт
    значение из окружения. Так сервис стартует и работает без Credentials на стенде.
    """
    if not (base_url and token):
        return environment
    return ChainedSecrets([CredentialsSecrets(client, base_url, token), environment])
