"""
Что обработчикам наборов env нужно от хранилища наборов
"""

from dataclasses import dataclass, field
from typing import Protocol
from uuid import UUID


@dataclass(frozen=True, slots=True)
class StoredEnvSet:
    """
    Метаданные набора из Credentials и, если запрошено, его содержимое
    """

    id_: str
    name: str
    project_id: UUID
    target: str
    keys: list[str]
    content: str | None = field(default=None, repr=False)


class EnvSetStore(Protocol):
    """
    Хранилище наборов env проектов
    """

    def read(self, env_set_id: UUID, project_id: UUID) -> StoredEnvSet:
        """
        Получить набор проекта вместе с содержимым
        """
        ...

    def describe(self, env_set_id: UUID, project_id: UUID) -> StoredEnvSet:
        """
        Получить метаданные набора проекта без содержимого
        """
        ...

    def create(self, name: str, project_id: UUID, target: str, content: str) -> StoredEnvSet:
        """
        Сохранить новый набор проекта
        """
        ...

    def replace(
        self, env_set_id: UUID, project_id: UUID, target: str, content: str
    ) -> StoredEnvSet:
        """
        Заменить содержимое и путь файла набора проекта
        """
        ...
