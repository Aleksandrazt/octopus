"""
Учётная запись iCloud для календаря: запись «Логин и пароль» из Credentials
"""

import os
from collections.abc import Mapping
from typing import Final, Protocol

from services.common.errors import IntegrationError
from services.common.secrets import ServiceRecord
from services.planner.contracts import Account, CalendarUnavailableError

DEFAULT_ACCOUNT_KEY: Final = "appleid"
# Начальная настройка без Credentials
APPLE_ID_VARIABLE: Final = "APPLE_ID"
APPLE_PASSWORD_VARIABLE: Final = "APPLE_APP_PASSWORD"
ERROR_CREDENTIALS: Final = "Хранилище учётных данных недоступно"


class ServiceRecords(Protocol):
    """
    Источник записей Credentials по машинному ключу
    """

    async def record(self, key: str) -> ServiceRecord | None:
        """
        Возвращает запись или None, если её нет
        """
        ...


class AppleAccounts:
    """
    Берёт Apple ID из логина, а пароль приложения из пароля записи Credentials

    Без записи используются переменные APPLE_ID и APPLE_APP_PASSWORD.
    """

    def __init__(
        self, records: ServiceRecords, key: str, env: Mapping[str, str] = os.environ
    ) -> None:
        """
        Запомнить источник записей, машинный ключ и окружение
        """
        self._records = records
        self._key = key
        self._env = env

    async def account(self) -> Account | None:
        """
        Учётная запись из Credentials или окружения
        """
        try:
            record = await self._records.record(self._key)
        except IntegrationError:
            raise CalendarUnavailableError(ERROR_CREDENTIALS) from None
        if record is not None:
            return self._from_record(record)
        user = (self._env.get(APPLE_ID_VARIABLE) or "").strip()
        password = (self._env.get(APPLE_PASSWORD_VARIABLE) or "").strip()
        return Account(user, password) if user and password else None

    def _from_record(self, record: ServiceRecord) -> Account:
        """
        Пара из записи; без логина подсказать, что заполнить
        """
        user = (record.username or "").strip()
        if not user:
            raise CalendarUnavailableError(
                f"В записи с ключом {self._key} нет логина: укажи там Apple ID"
            )
        return Account(user, record.value.strip())
