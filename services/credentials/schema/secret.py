"""
Контракты API учётных данных

Значения принимаются как SecretStr, поэтому не попадают в repr и журналы.
Ответы со списками и метаданными значения не содержат; открытые значения отдают
только раскрытие одной записи и экспорт.
"""

from collections import Counter
from datetime import datetime
from typing import Annotated, Final, Literal, Self, cast
from uuid import UUID

from pydantic import (
    MISSING,
    AfterValidator,
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    SecretStr,
    StringConstraints,
    model_validator,
)
from pydantic_core import PydanticCustomError

from services.common.backup_format.passphrase import MIN_PASSPHRASE_LENGTH
from services.common.constant.enums import Service
from services.common.schemas.schema import BaseObject, FilteredQuery, SortedPagination
from services.common.schemas.sorting import SortField
from services.credentials.enums import SecretKind

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
SecretKey = Annotated[str, StringConstraints(pattern=r"^[a-z0-9][a-z0-9_.-]{0,199}$")]
SecretValue = Annotated[SecretStr, Field(min_length=1, max_length=64 * 1024)]
Search = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
GroupName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
FieldName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
FieldValue = Annotated[str, StringConstraints(max_length=4096)]
MAX_FIELDS: Final = 50

EXPORT_FORMAT: Final = "octopus.credentials"
ENCRYPTED_EXPORT_FORMAT: Final = "octopus.credentials.encrypted"
EXPORT_VERSION: Final = 1
MAX_IMPORT_ITEMS: Final = 5000
MAX_PASSPHRASE_LENGTH: Final = 1024
# Зашифрованный файл в base64: с запасом больше выгрузки из MAX_IMPORT_ITEMS обычных записей
MAX_ENCRYPTED_CHARS: Final = 64 * 1024 * 1024


class SecretField(BaseModel):
    """
    Открытое дополнительное поле записи: модель API, строка подключения, хост

    Поля не шифруются, поэтому секретное значение хранится только в value записи.
    """

    model_config = ConfigDict(from_attributes=True)

    name: FieldName
    value: FieldValue


def unique_field_names(fields: list[SecretField]) -> list[SecretField]:
    """
    Запретить повтор названий: сервис получает поля словарём по названию
    """
    counts = Counter(field.name for field in fields)
    repeated = sorted(name for name, count in counts.items() if count > 1)
    if repeated:
        raise PydanticCustomError(
            "duplicate_field_name",
            "Название доп. поля повторяется: {names}",
            {"names": ", ".join(repeated)},
        )
    return fields


SecretFields = Annotated[
    list[SecretField], Field(max_length=MAX_FIELDS), AfterValidator(unique_field_names)
]


class SecretMetadata(BaseModel):
    """
    Открытые поля записи, общие для создания и изменения

    group объединяет записи в списке, source подписывает, откуда взято значение.
    """

    group: GroupName | None = None
    source: str | None = None
    username: str | None = None
    url: str | None = None
    notes: str | None = None
    fields: SecretFields = []


KIND_VALUE_ERRORS: Final = {
    "value_required": "Для этого вида нужно значение",
    "value_forbidden": "Ссылка хранится без значения",
    "url_required": "Для ссылки нужен адрес",
}


def kind_value_error(kind: SecretKind, has_value: bool, url: str | None) -> str | None:
    """
    Код несоответствия записи виду: ссылке нужен адрес без значения, остальным — значение
    """
    if kind.has_value:
        return None if has_value else "value_required"
    if has_value:
        return "value_forbidden"
    return None if url and url.strip() else "url_required"


class CreateSecret(SecretMetadata):
    """
    Создание записи; значение не передаётся только для ссылки
    """

    name: Name
    kind: SecretKind
    value: SecretValue | None = None
    key: SecretKey | None = None
    allowed_services: list[Service] = []

    @model_validator(mode="after")
    def value_matches_kind(self) -> Self:
        """
        Проверить, что значение и адрес соответствуют виду записи
        """
        error = kind_value_error(self.kind, self.value is not None, self.url)
        if error:
            raise PydanticCustomError(error, KIND_VALUE_ERRORS[error])
        return self


class UpdateSecret(SecretMetadata):
    """
    Изменение записи; пропущенные поля сохраняют значения

    Соответствие значения виду проверяет сервис: ему известен прежний вид записи.
    """

    # MISSING означает пропуск поля PATCH и исключается из JSON и схемы ответа
    name: Name | MISSING = MISSING
    kind: SecretKind | MISSING = MISSING
    value: SecretValue | MISSING = MISSING
    key: SecretKey | None = None
    allowed_services: list[Service] | MISSING = MISSING


class SecretFilter(BaseModel):
    """
    Поиск по названию, логину, адресу и источнику, отбор по виду, группе и машинному ключу
    """

    search: Search | None = None
    kind: SecretKind | None = None
    group: GroupName | None = None
    key: SecretKey | None = None


class SecretSortField(SortField):
    """
    Поля сортировки записей
    """

    NAME = "name", str
    CREATED_AT = "created_at", cast(type, AwareDatetime)


class SecretListQuery(SecretFilter, SortedPagination[SecretSortField], FilteredQuery[SecretFilter]):
    """
    Параметры списка записей
    """


class ReadSecret(BaseObject):
    """
    Метаданные записи без значения
    """

    model_config = ConfigDict(from_attributes=True)

    name: str
    kind: SecretKind
    key: str | None
    group: str | None
    source: str | None
    username: str | None
    url: str | None
    notes: str | None
    fields: list[SecretField]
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


class ServiceSecret(RevealedSecret):
    """
    Значение, логин и открытые поля записи для сервиса-потребителя

    Логин нужен сервисам, которые входят во внешнюю систему по паре «логин и пароль»,
    например Planner в календарь iCloud.
    """

    username: str | None = None
    fields: dict[str, str]


class SecretGroup(BaseModel):
    """
    Группа записей и количество записей в ней
    """

    name: str
    count: int


class ExportedSecret(BaseModel):
    """
    Запись в файле экспорта: метаданные и открытое значение
    """

    model_config = ConfigDict(from_attributes=True)

    name: str
    kind: SecretKind
    group: str | None
    source: str | None
    key: str | None
    username: str | None
    url: str | None
    notes: str | None
    fields: list[SecretField]
    allowed_services: list[str]
    value: str | None


class SecretsExport(BaseModel):
    """
    Файл экспорта всех записей; его же принимает импорт
    """

    format: Literal["octopus.credentials"] = EXPORT_FORMAT
    version: Literal[1] = EXPORT_VERSION
    exported_at: datetime
    items: list[ExportedSecret]


class SecretsImport(BaseModel):
    """
    Записи для импорта из файла экспорта

    Записи с машинным ключом обновляют запись с тем же ключом, остальные — запись
    с тем же названием в той же группе. Не найденные создаются.
    """

    format: Literal["octopus.credentials"]
    version: Literal[1]
    items: Annotated[list[CreateSecret], Field(max_length=MAX_IMPORT_ITEMS)]

    @model_validator(mode="after")
    def unique_keys(self) -> Self:
        """
        Запретить повтор машинного ключа внутри файла
        """
        counts = Counter(item.key for item in self.items if item.key is not None)
        repeated = sorted(key for key, count in counts.items() if count > 1)
        if repeated:
            raise PydanticCustomError(
                "duplicate_key",
                "Машинный ключ повторяется в файле: {keys}",
                {"keys": ", ".join(repeated)},
            )
        return self


class ExportPassphrase(BaseModel):
    """
    Пароль, которым шифруется файл выгрузки; короткий пароль не принимается
    """

    passphrase: Annotated[
        SecretStr, Field(min_length=MIN_PASSPHRASE_LENGTH, max_length=MAX_PASSPHRASE_LENGTH)
    ]


class EncryptedSecretsExport(BaseModel):
    """
    Зашифрованный файл экспорта: внутри data в base64 — файл SecretsExport

    Шифрование то же, что у резервных копий: AES-256-GCM по блокам, ключ из пароля
    через scrypt. Открыто видно только формат и время выгрузки.
    """

    format: Literal["octopus.credentials.encrypted"] = ENCRYPTED_EXPORT_FORMAT
    version: Literal[1] = EXPORT_VERSION
    exported_at: datetime | None = None
    data: Annotated[str, StringConstraints(min_length=1, max_length=MAX_ENCRYPTED_CHARS)]


class EncryptedSecretsImport(BaseModel):
    """
    Зашифрованный файл экспорта и пароль к нему для импорта
    """

    passphrase: Annotated[SecretStr, Field(min_length=1, max_length=MAX_PASSPHRASE_LENGTH)]
    file: EncryptedSecretsExport


class ImportResult(BaseModel):
    """
    Сколько записей импорт создал и сколько обновил
    """

    created: int
    updated: int


class StoredSecret(BaseModel):
    """
    Запись для сохранения: метаданные и зашифрованное значение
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
    fields: list[SecretField]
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
