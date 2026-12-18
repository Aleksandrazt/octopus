"""
Учётная запись iCloud для календаря: запись «Логин и пароль» из Credentials
"""

from typing import Final, Protocol

from services.common.errors import IntegrationError
from services.common.secrets import ServiceRecord
from services.planner.contracts import Account, CalendarUnavailableError

DEFAULT_ACCOUNT_KEY: Final = "appleid"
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

    Без записи используется запасная учётная запись из настроек сервиса, если она задана.
    """

    def __init__(self, records: ServiceRecords, key: str, fallback: Account | None) -> None:
        """
        Запомнить источник записей, машинный ключ и запасную учётную запись
        """
        self._records = records
        self._key = key
        self._fallback = fallback

    async def account(self) -> Account | None:
        """
        Учётная запись из Credentials или запасная из настроек
        """
        try:
            record = await self._records.record(self._key)
        except IntegrationError:
            raise CalendarUnavailableError(ERROR_CREDENTIALS) from None
        return self._fallback if record is None else self._from_record(record)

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
