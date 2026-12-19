"""
Учётная запись iCloud для календаря: запись «Логин и пароль» из Credentials или окружения
"""

from typing import Final, Protocol

from services.common.errors import IntegrationError
from services.common.secrets import ServiceRecord
from services.planner.contracts import Account, CalendarUnavailableError

DEFAULT_ACCOUNT_KEY: Final = "appleid"
ERROR_CREDENTIALS: Final = "Хранилище учётных данных недоступно"


class ServiceRecords(Protocol):
    """
    Источник записей по машинному ключу: Credentials, окружение или их цепочка
    """

    async def record(self, key: str) -> ServiceRecord | None:
        """
        Возвращает запись или None, если её нет
        """
        ...


class AppleAccounts:
    """
    Берёт Apple ID из логина, а пароль приложения из пароля записи

    Откуда запись — из Credentials или из APPLE_ID и APPLE_APP_PASSWORD, — решает источник,
    собранный при запуске сервиса.
    """

    def __init__(self, records: ServiceRecords, key: str) -> None:
        """
        Запомнить источник записей и машинный ключ
        """
        self._records = records
        self._key = key

    async def account(self) -> Account | None:
        """
        Учётная запись из записи; без записи календарь не настроен
        """
        try:
            record = await self._records.record(self._key)
        except IntegrationError:
            raise CalendarUnavailableError(ERROR_CREDENTIALS) from None
        return None if record is None else self._from_record(record)

    def _from_record(self, record: ServiceRecord) -> Account:
        """
        Пара из записи; без логина подсказать, что заполнить
        """
        user = (record.username or "").strip()
        if not user:
            raise CalendarUnavailableError(
                f"В записи с ключом {self._key} нет логина: укажи там Apple ID или задай APPLE_ID"
            )
        return Account(user, record.value.strip())
