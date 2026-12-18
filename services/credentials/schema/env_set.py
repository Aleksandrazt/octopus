"""
Контракты наборов переменных окружения проектов
"""

import re
from datetime import datetime
from pathlib import PurePosixPath, PureWindowsPath
from typing import Annotated, Final
from uuid import UUID

from pydantic import (
    MISSING,
    AfterValidator,
    AliasChoices,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
)

DEFAULT_TARGET: Final = ".env"
TARGET_MAX: Final = 256
# Предел совпадает с ограничением записи .env в Execution Worker
CONTENT_MAX_BYTES: Final = 256 * 1024
ENV_KEY: Final = re.compile(r"[A-Za-z_][A-Za-z0-9_.-]*")
EXPORT_PREFIX: Final = "export "
# Сравнение без учёта регистра: каталоги с хоста Windows его не различают
FORBIDDEN_PARTS: Final = frozenset({"..", ".git"})
# То же правило, что у Execution Worker: набор пишется только в файл .env или .env.<имя>
ENV_FILE_NAME: Final = re.compile(r"\.env(\.[\w-]+)?", re.IGNORECASE | re.ASCII)
NOT_ENV_FILE: Final = "Путь должен вести к файлу .env или .env.<имя>, например api/.env.dev"


def env_keys(content: str) -> list[str]:
    """
    Имена переменных из текста dotenv в порядке файла, без повторов и комментариев
    """
    keys: dict[str, None] = {}
    for raw in content.splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        line = line.removeprefix(EXPORT_PREFIX).lstrip()
        name, separator, _ = line.partition("=")
        name = name.strip()
        if separator and ENV_KEY.fullmatch(name):
            keys.setdefault(name)
    return list(keys)


def validate_target(value: str) -> str:
    """
    Проверить, что путь ведёт к файлу .env внутри репозитория и не выходит за его пределы

    Проверяются только создание и изменение: прочитанные из базы записи схема не проверяет.
    """
    windows = PureWindowsPath(value)
    path = PurePosixPath(value)
    if "\\" in value or path.is_absolute() or windows.is_absolute() or windows.drive:
        raise ValueError("Укажи путь внутри репозитория через /, например .env или api/.env")
    parts = {part.casefold() for part in path.parts}
    if not path.parts or value.endswith("/") or FORBIDDEN_PARTS.intersection(parts):
        raise ValueError("Путь не должен указывать на каталог, .git или выходить через ..")
    if not ENV_FILE_NAME.fullmatch(path.name):
        raise ValueError(NOT_ENV_FILE)
    return str(path)


def validate_content(value: str) -> str:
    """
    Ограничить размер содержимого файла
    """
    if len(value.encode("utf-8")) > CONTENT_MAX_BYTES:
        raise ValueError("Файл env больше 256 КиБ")
    return value


EnvSetName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
EnvTarget = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=TARGET_MAX),
    AfterValidator(validate_target),
]
EnvContent = Annotated[str, AfterValidator(validate_content)]


class CreateEnvSet(BaseModel):
    """
    Новый набор переменных окружения проекта
    """

    name: EnvSetName
    project_id: UUID
    target: EnvTarget = DEFAULT_TARGET
    content: EnvContent


class UpdateEnvSet(BaseModel):
    """
    Изменение названия, пути файла или содержимого набора
    """

    # MISSING означает пропуск поля PATCH
    name: EnvSetName | MISSING = MISSING
    target: EnvTarget | MISSING = MISSING
    content: EnvContent | MISSING = MISSING


class ReadEnvSet(BaseModel):
    """
    Метаданные набора без значений переменных
    """

    model_config = ConfigDict(from_attributes=True)

    id: UUID = Field(validation_alias=AliasChoices("id", "id_"))
    name: str
    project_id: UUID
    target: str
    keys: list[str]
    created_at: datetime
    updated_at: datetime


class EnvSetList(BaseModel):
    """
    Наборы проекта по названию
    """

    items: list[ReadEnvSet]


class EnvSetListQuery(BaseModel):
    """
    Отбор наборов по проекту
    """

    project_id: UUID | None = None


class EnvSetContent(BaseModel):
    """
    Расшифрованное содержимое файла набора
    """

    content: str


class ServiceEnvSet(ReadEnvSet):
    """
    Набор с содержимым для Execution Worker
    """

    content: str


class ReplaceEnvSetContent(BaseModel):
    """
    Новое содержимое набора, снятое Worker из файла проекта, и путь этого файла
    """

    project_id: UUID
    content: EnvContent
    target: EnvTarget | MISSING = MISSING


class WorkerEnvSetQuery(BaseModel):
    """
    Проект, которому должен принадлежать набор, и нужно ли содержимое
    """

    project_id: UUID
    include_content: bool = True
