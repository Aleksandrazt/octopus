"""
Сценарии хранения и выдачи учётных данных
"""

import logging
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from typing import Final, override
from uuid import UUID, uuid4

from services.common.crud import CrudService
from services.common.db.transactions import Transactions
from services.credentials.access_journal import AccessLog, AccessRecord
from services.credentials.access_policy import ServiceAccess
from services.credentials.cipher import Cipher, Sealed
from services.credentials.contracts import SecretData, Secrets
from services.credentials.enums import AccessAction, AccessOutcome
from services.credentials.schema.secret import (
    KIND_VALUE_ERRORS,
    CreateSecret,
    SecretFilter,
    StoredSecret,
    StoredUpdate,
    UpdateSecret,
    kind_value_error,
)

logger = logging.getLogger(__name__)


class SecretNotFoundError(LookupError):
    """
    Запись не найдена
    """


class AccessDeniedError(PermissionError):
    """
    Сервису не разрешено читать значение записи
    """


class KindValueError(ValueError):
    """
    Значение или адрес не соответствуют виду записи после изменения
    """

    def __init__(self, code: str) -> None:
        """
        Сохранить код несоответствия и понятное сообщение
        """
        super().__init__(KIND_VALUE_ERRORS[code])
        self.code = code


# Ссылка не хранит секрет, но колонки шифротекста обязательны: шифруем пустую строку
NO_VALUE: Final = ""


@dataclass(frozen=True, slots=True)
class OpenedSecret:
    """
    Запись с расшифрованным значением; у ссылки значения нет
    """

    secret: SecretData
    value: str | None


@dataclass(frozen=True, slots=True)
class ImportCounts:
    """
    Сколько записей импорт создал и сколько обновил
    """

    created: int
    updated: int


@dataclass(frozen=True, slots=True)
class ServiceValue:
    """
    Значение, логин и открытые поля записи для сервиса-потребителя
    """

    value: str
    username: str | None
    fields: Mapping[str, str]


def sealed_fields(sealed: Sealed) -> dict[str, str | bytes]:
    """
    Поля хранилища с зашифрованным значением
    """
    return {"key_id": sealed.key_id, "nonce": sealed.nonce, "ciphertext": sealed.ciphertext}


def sealed_of(secret: SecretData) -> Sealed:
    """
    Зашифрованное значение сохранённой записи
    """
    return Sealed(secret.key_id, secret.nonce, secret.ciphertext)


class SecretService[Session](
    CrudService[Session, SecretData, CreateSecret, UpdateSecret, SecretFilter, Secrets]
):
    """
    Шифрует значения перед сохранением и выдаёт их пользователю или разрешённому сервису
    """

    def __init__(
        self,
        engine: Transactions[Session],
        repository_factory: Callable[[Session], Secrets],
        cipher: Cipher,
        access: ServiceAccess,
        journal: AccessLog,
    ) -> None:
        """
        Сохранить движок, фабрику репозиториев, шифр, правила доступа сервисов и журнал выдачи
        """
        super().__init__(engine, repository_factory)
        self._cipher = cipher
        self._access = access
        self._journal = journal

    @override
    async def create(self, record: CreateSecret) -> UUID:
        """
        Зашифровать значение, привязав его к новому UUID, и сохранить запись
        """
        record_id = uuid4()
        async with self._repository() as repository:
            await repository.create(self._stored(record_id, record))
        return record_id

    @override
    async def update(self, record_id: UUID, record: UpdateSecret) -> bool:
        """
        Обновить метаданные и перешифровать значение, если оно передано

        При переводе в ссылку прежнее значение стирается, при переводе из ссылки
        в другой вид новое значение обязательно.
        """
        changes = record.model_dump(exclude_unset=True, exclude={"value"})
        async with self._repository() as repository:
            current = await repository.get(record_id)
            if current is None:
                return False
            value = self._updated_value(current, record)
            if value is not None:
                changes |= sealed_fields(self._cipher.seal(record_id, value))
            return (
                await repository.update(record_id, StoredUpdate.model_validate(changes)) is not None
            )

    @staticmethod
    def _updated_value(current: SecretData, record: UpdateSecret) -> str | None:
        """
        Новое значение для шифрования или None, если сохранённое остаётся

        Raises:
            KindValueError: значение или адрес не подходят итоговому виду записи
        """
        fields_set = record.model_fields_set
        kind = record.kind if "kind" in fields_set else current.kind
        url = record.url if "url" in fields_set else current.url
        value_given = "value" in fields_set
        # Сохранённое значение засчитывается, только если прежний вид его хранил
        error = kind_value_error(
            kind, value_given or (kind.has_value and current.kind.has_value), url
        )
        if error:
            raise KindValueError(error)
        if value_given:
            return record.value.get_secret_value()
        return NO_VALUE if not kind.has_value and current.kind.has_value else None

    async def groups(self) -> list[tuple[str, int]]:
        """
        Перечислить группы с числом записей
        """
        async with self._repository() as repository:
            return list(await repository.groups())

    async def export_all(
        self, caller: str, action: AccessAction = AccessAction.EXPORT
    ) -> list[OpenedSecret]:
        """
        Расшифровать все записи для файла экспорта и записать выгрузку в журнал
        """
        async with self._repository() as repository:
            secrets = await repository.all_secrets()
        opened = [self._opened(secret) for secret in secrets]
        await self._journal.record(
            AccessRecord(action, AccessOutcome.GRANTED, caller, items=len(opened))
        )
        logger.info("Экспортированы значения %d записей", len(opened))
        return opened

    async def import_many(self, records: Sequence[CreateSecret]) -> ImportCounts:
        """
        Создать или заменить записи из файла в одной транзакции

        Ошибка в любой записи отменяет импорт целиком.
        """
        created = updated = 0
        # Каждая запись базы заменяется не больше одного раза за импорт
        handled: set[UUID] = set()
        async with self._repository() as repository:
            for record in records:
                existing = await repository.matching(
                    record.key, record.name, record.group, skip=handled
                )
                if existing is None:
                    record_id = uuid4()
                    await repository.create(self._stored(record_id, record))
                    created += 1
                else:
                    record_id = existing.id_
                    await repository.update(record_id, self._replacement(record_id, record))
                    updated += 1
                handled.add(record_id)
        logger.info("Импорт: создано %d, обновлено %d записей", created, updated)
        return ImportCounts(created=created, updated=updated)

    async def reveal(self, record_id: UUID, caller: str) -> str:
        """
        Расшифровать значение по запросу пользователя и записать выдачу в журнал
        """
        secret = await self.get(record_id)
        if secret is None:
            raise SecretNotFoundError(record_id)
        value = self._cipher.open(secret.id_, sealed_of(secret))
        await self._journal.record(
            AccessRecord(AccessAction.REVEAL, AccessOutcome.GRANTED, caller, secret.id_, secret.key)
        )
        logger.info("Значение записи %s выдано пользователю", record_id)
        return value

    def _seal(self, record_id: UUID, record: CreateSecret) -> dict[str, str | bytes]:
        """
        Зашифровать значение записи, привязав его к UUID
        """
        value = record.value.get_secret_value() if record.value else NO_VALUE
        return sealed_fields(self._cipher.seal(record_id, value))

    def _stored(self, record_id: UUID, record: CreateSecret) -> StoredSecret:
        """
        Новая запись для хранилища с зашифрованным значением
        """
        return StoredSecret.model_validate(
            {
                "id_": record_id,
                **record.model_dump(exclude={"value"}),
                **self._seal(record_id, record),
            }
        )

    def _replacement(self, record_id: UUID, record: CreateSecret) -> StoredUpdate:
        """
        Полная замена полей и значения существующей записи
        """
        return StoredUpdate.model_validate(
            record.model_dump(exclude={"value"}) | self._seal(record_id, record)
        )

    def _opened(self, secret: SecretData) -> OpenedSecret:
        """
        Запись для файла экспорта с расшифрованным значением
        """
        value = self._cipher.open(secret.id_, sealed_of(secret)) if secret.kind.has_value else None
        return OpenedSecret(secret, value)

    async def value_for_service(self, key: str, service: str) -> ServiceValue:
        """
        Выдать значение, логин и открытые поля по машинному ключу разрешённому сервису

        Ссылка значения не хранит, поэтому для сервисов её нет: пустую строку
        потребитель принял бы за настоящий секрет.
        """
        async with self._repository() as repository:
            secret = await repository.by_key(key)
        if secret is None or not secret.kind.has_value:
            raise SecretNotFoundError(key)
        if not self._access.allows(service, secret.allowed_services):
            await self._journal.record(
                AccessRecord(
                    AccessAction.SERVICE_VALUE, AccessOutcome.DENIED, service, secret.id_, key
                )
            )
            logger.warning("Сервису %s отказано в доступе к ключу %s", service, key)
            raise AccessDeniedError(key)
        value = ServiceValue(
            value=self._cipher.open(secret.id_, sealed_of(secret)),
            username=secret.username,
            fields={field["name"]: field["value"] for field in secret.fields},
        )
        await self._journal.record(
            AccessRecord(
                AccessAction.SERVICE_VALUE, AccessOutcome.GRANTED, service, secret.id_, key
            )
        )
        logger.info("Значение ключа %s выдано сервису %s", key, service)
        return value
