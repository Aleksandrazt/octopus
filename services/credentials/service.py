"""
Сценарии хранения и выдачи учётных данных
"""

import logging
from collections.abc import Callable, Sequence
from typing import override
from uuid import UUID, uuid4

from services.common.constant.enums import Service
from services.common.crud import CrudService
from services.common.db.transactions import Transactions
from services.credentials.access_policy import ServiceAccess
from services.credentials.cipher import Sealed, SecretCipher
from services.credentials.contracts import SecretData, Secrets
from services.credentials.schema.secret import (
    CreateSecret,
    ExportedSecret,
    ImportResult,
    SecretFilter,
    SecretGroup,
    ServiceSecret,
    StoredSecret,
    StoredUpdate,
    UpdateSecret,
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
        cipher: SecretCipher,
        access: ServiceAccess,
    ) -> None:
        """
        Сохранить движок, фабрику репозиториев, шифр и правила доступа сервисов
        """
        super().__init__(engine, repository_factory)
        self._cipher = cipher
        self._access = access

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
        """
        changes = record.model_dump(exclude_unset=True, exclude={"value"})
        if "value" in record.model_fields_set:
            changes |= sealed_fields(self._cipher.seal(record_id, record.value.get_secret_value()))
        async with self._repository() as repository:
            return (
                await repository.update(record_id, StoredUpdate.model_validate(changes)) is not None
            )

    async def groups(self) -> list[SecretGroup]:
        """
        Перечислить группы с числом записей
        """
        async with self._repository() as repository:
            rows = await repository.groups()
        return [SecretGroup(name=name, count=count) for name, count in rows]

    async def export_all(self) -> list[ExportedSecret]:
        """
        Расшифровать все записи для файла экспорта
        """
        async with self._repository() as repository:
            secrets = await repository.all_secrets()
        logger.info("Экспортированы значения %d записей", len(secrets))
        return [self._exported(secret) for secret in secrets]

    async def import_many(self, records: Sequence[CreateSecret]) -> ImportResult:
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
        return ImportResult(created=created, updated=updated)

    async def reveal(self, record_id: UUID) -> str:
        """
        Расшифровать значение по запросу пользователя
        """
        secret = await self.get(record_id)
        if secret is None:
            raise SecretNotFoundError(record_id)
        logger.info("Значение записи %s выдано пользователю", record_id)
        return self._cipher.open(secret.id_, sealed_of(secret))

    def _seal(self, record_id: UUID, record: CreateSecret) -> dict[str, str | bytes]:
        """
        Зашифровать значение записи, привязав его к UUID
        """
        return sealed_fields(self._cipher.seal(record_id, record.value.get_secret_value()))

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

    def _exported(self, secret: SecretData) -> ExportedSecret:
        """
        Запись файла экспорта с расшифрованным значением
        """
        metadata = {
            name: getattr(secret, name) for name in ExportedSecret.model_fields if name != "value"
        }
        value = self._cipher.open(secret.id_, sealed_of(secret))
        return ExportedSecret.model_validate(metadata | {"value": value})

    def identify(self, token: str) -> Service | None:
        """
        Определить сервис-потребитель по токену
        """
        return self._access.identify(token)

    async def value_for_service(self, key: str, service: Service) -> ServiceSecret:
        """
        Выдать значение и открытые поля по машинному ключу разрешённому сервису
        """
        async with self._repository() as repository:
            secret = await repository.by_key(key)
        if secret is None:
            raise SecretNotFoundError(key)
        if not self._access.allows(service, secret.allowed_services):
            logger.warning("Сервису %s отказано в доступе к ключу %s", service, key)
            raise AccessDeniedError(key)
        logger.info("Значение ключа %s выдано сервису %s", key, service)
        return ServiceSecret(
            value=self._cipher.open(secret.id_, sealed_of(secret)),
            fields={field["name"]: field["value"] for field in secret.fields},
        )
