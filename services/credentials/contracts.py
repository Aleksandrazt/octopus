"""
Контракты хранения, нужные сценариям Credentials
"""

from collections.abc import Collection, Sequence
from datetime import datetime
from typing import Protocol
from uuid import UUID

from services.common.crud import CrudStore
from services.credentials.enums import SecretKind
from services.credentials.schema.secret import SecretFilter, StoredSecret, StoredUpdate


class SecretData(Protocol):
    """
    Поля записи независимо от способа хранения
    """

    id_: UUID
    name: str
    kind: SecretKind
    key: str | None
    group: str | None
    source: str | None
    username: str | None
    url: str | None
    notes: str | None
    fields: Sequence[dict[str, str]]
    allowed_services: Sequence[str]
    key_id: str
    nonce: bytes
    ciphertext: bytes
    created_at: datetime
    updated_at: datetime


class Secrets(CrudStore[SecretData, StoredSecret, StoredUpdate, SecretFilter], Protocol):
    """
    Операции хранения записей Credentials
    """

    async def by_key(self, key: str) -> SecretData | None:
        """
        Находит запись по машинному ключу
        """
        ...

    async def matching(
        self, key: str | None, name: str, group: str | None, skip: Collection[UUID] = ()
    ) -> SecretData | None:
        """
        Находит запись, которую заменяет импортируемая: по ключу или по названию в группе
        """
        ...

    async def groups(self) -> Sequence[tuple[str, int]]:
        """
        Возвращает названия групп и число записей в каждой
        """
        ...

    async def all_secrets(self) -> Sequence[SecretData]:
        """
        Возвращает все записи по группам и названиям
        """
        ...
