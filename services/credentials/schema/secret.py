"""
Контракты API учётных данных

Значения принимаются как SecretStr, поэтому не попадают в repr и журналы.
Ответы со списками и метаданными значения не содержат.
"""

from datetime import datetime
from typing import Annotated, cast
from uuid import UUID

from pydantic import (
    MISSING,
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    SecretStr,
    StringConstraints,
)

from services.common.constant.enums import Service
from services.common.schemas.schema import BaseObject, SortedPagination
from services.common.schemas.sorting import SortField
from services.credentials.enums import SecretKind

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
SecretKey = Annotated[str, StringConstraints(pattern=r"^[a-z0-9][a-z0-9_.-]{0,199}$")]
SecretValue = Annotated[SecretStr, Field(min_length=1, max_length=64 * 1024)]
Search = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]


class SecretMetadata(BaseModel):
    """
    Открытые поля записи, общие для создания и изменения
    """

    username: str | None = None
    url: str | None = None
    notes: str | None = None


class CreateSecret(SecretMetadata):
    """
    Создание записи со значением
    """

    name: Name
    kind: SecretKind
    value: SecretValue
    key: SecretKey | None = None
    allowed_services: list[Service] = []


class UpdateSecret(SecretMetadata):
    """
    Изменение записи; пропущенные поля сохраняют значения
    """

    # MISSING означает пропуск поля PATCH и исключается из JSON и схемы ответа
    name: Name | MISSING = MISSING
    kind: SecretKind | MISSING = MISSING
    value: SecretValue | MISSING = MISSING
    key: SecretKey | None = None
    allowed_services: list[Service] | MISSING = MISSING


class SecretFilter(BaseModel):
    """
    Поиск по названию, логину и адресу, отбор по виду и машинному ключу
    """

    search: Search | None = None
    kind: SecretKind | None = None
    key: SecretKey | None = None


class SecretSortField(SortField):
    """
    Поля сортировки записей
    """

    NAME = "name", str
    CREATED_AT = "created_at", cast(type, AwareDatetime)


class SecretListQuery(SecretFilter, SortedPagination[SecretSortField]):
    """
    Параметры списка записей
    """

    def filters(self) -> SecretFilter:
        """
        Выделить фильтры из параметров списка
        """
        return SecretFilter(search=self.search, kind=self.kind, key=self.key)


class ReadSecret(BaseObject):
    """
    Метаданные записи без значения
    """

    model_config = ConfigDict(from_attributes=True)

    name: str
    kind: SecretKind
    key: str | None
    username: str | None
    url: str | None
    notes: str | None
    allowed_services: list[str]
    created_at: datetime
    updated_at: datetime


class SecretPage(BaseModel):
    """
    Страница записей и курсор следующей страницы
    """

    items: list[ReadSecret]
    next_cursor: str | None


class RevealedSecret(BaseModel):
    """
    Расшифрованное значение для копирования
    """

    value: str


class StoredSecret(BaseModel):
    """
    Запись для сохранения: метаданные и зашифрованное значение
    """

    id_: UUID
    name: str
    kind: SecretKind
    key: str | None
    username: str | None
    url: str | None
    notes: str | None
    allowed_services: list[str]
    key_id: str
    nonce: bytes
    ciphertext: bytes


class StoredUpdate(SecretMetadata):
    """
    Изменение записи для хранилища; содержит только переданные поля
    """

    name: str | MISSING = MISSING
    kind: SecretKind | MISSING = MISSING
    key: str | None = None
    allowed_services: list[str] | MISSING = MISSING
    key_id: str | MISSING = MISSING
    nonce: bytes | MISSING = MISSING
    ciphertext: bytes | MISSING = MISSING
