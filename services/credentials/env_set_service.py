"""
Сценарии хранения наборов переменных окружения проектов
"""

import logging
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Final, Protocol
from uuid import UUID, uuid4

from services.common.db.transactions import Transactions
from services.common.db.unit_of_work import UnitOfWork
from services.credentials.access_journal import AccessLog, AccessRecord
from services.credentials.cipher import Cipher, Sealed
from services.credentials.enums import AccessAction, AccessOutcome
from services.credentials.schema.env_set import CreateEnvSet, UpdateEnvSet, env_keys

logger = logging.getLogger(__name__)

# Домен шифрования наборов: их шифротекст не откроется как запись Credentials и наоборот
ENV_SET_DOMAIN: Final = b"env_set:"


class EnvSetNotFoundError(LookupError):
    """
    Набор не найден или принадлежит другому проекту
    """


class EnvSetData(Protocol):
    """
    Поля набора независимо от способа хранения
    """

    id_: UUID
    name: str
    project_id: UUID
    target: str
    keys: Sequence[str]
    key_id: str
    nonce: bytes
    ciphertext: bytes
    created_at: datetime
    updated_at: datetime


class EnvSets(Protocol):
    """
    Операции хранения, нужные сценариям наборов env
    """

    async def add(self, values: Mapping[str, object]) -> None:
        """
        Сохраняет новый набор
        """
        ...

    async def get(self, env_set_id: UUID) -> EnvSetData | None:
        """
        Читает набор
        """
        ...

    async def get_for_update(self, env_set_id: UUID) -> EnvSetData | None:
        """
        Читает набор и блокирует его строку до конца транзакции
        """
        ...

    async def list(self, project_id: UUID | None) -> Sequence[EnvSetData]:
        """
        Перечисляет наборы
        """
        ...

    async def change(self, env_set_id: UUID, values: Mapping[str, object]) -> bool:
        """
        Обновляет поля набора
        """
        ...

    async def delete_many(self, env_set_ids: Sequence[UUID]) -> int:
        """
        Удаляет наборы
        """
        ...


@dataclass(frozen=True, slots=True)
class OpenedEnvSet:
    """
    Набор вместе с расшифрованным содержимым файла
    """

    env_set: EnvSetData
    content: str


class EnvSetService[Session]:
    """
    Шифрует содержимое файлов env и выдаёт его пользователю или Execution Worker
    """

    def __init__(
        self,
        engine: Transactions[Session],
        repository_factory: Callable[[Session], EnvSets],
        cipher: Cipher,
        journal: AccessLog,
    ) -> None:
        """
        Сохранить движок транзакций, фабрику репозитория, шифр и журнал выдачи
        """
        self._repository = UnitOfWork(engine, repository_factory)
        self._cipher = cipher
        self._journal = journal

    def _sealed_content(self, env_set_id: UUID, content: str) -> dict[str, object]:
        """
        Зашифрованное содержимое и открытые имена переменных для сохранения
        """
        sealed = self._cipher.seal(env_set_id, content, ENV_SET_DOMAIN)
        return {
            "keys": env_keys(content),
            "key_id": sealed.key_id,
            "nonce": sealed.nonce,
            "ciphertext": sealed.ciphertext,
        }

    async def create(self, record: CreateEnvSet) -> UUID:
        """
        Зашифровать содержимое, привязав его к новому UUID, и сохранить набор
        """
        env_set_id = uuid4()
        values = {
            "id_": env_set_id,
            "name": record.name,
            "project_id": record.project_id,
            "target": record.target,
            **self._sealed_content(env_set_id, record.content),
        }
        async with self._repository() as repository:
            await repository.add(values)
        return env_set_id

    async def list(self, project_id: UUID | None) -> list[EnvSetData]:
        """
        Перечислить наборы без расшифровки содержимого
        """
        async with self._repository() as repository:
            return list(await repository.list(project_id))

    async def get(self, env_set_id: UUID) -> EnvSetData:
        """
        Прочитать метаданные набора
        """
        async with self._repository() as repository:
            item = await repository.get(env_set_id)
        if item is None:
            raise EnvSetNotFoundError(env_set_id)
        return item

    async def update(self, env_set_id: UUID, record: UpdateEnvSet) -> None:
        """
        Изменить метаданные и перешифровать содержимое, если оно передано
        """
        changes: dict[str, object] = record.model_dump(exclude_unset=True, exclude={"content"})
        if "content" in record.model_fields_set:
            changes |= self._sealed_content(env_set_id, str(record.content))
        async with self._repository() as repository:
            if not changes:
                found = await repository.get(env_set_id) is not None
            else:
                found = await repository.change(env_set_id, changes)
        if not found:
            raise EnvSetNotFoundError(env_set_id)

    async def reveal(self, env_set_id: UUID, caller: str) -> str:
        """
        Расшифровать содержимое набора для пользователя и записать выдачу в журнал
        """
        opened = await self._open(env_set_id)
        await self._journal.record(
            AccessRecord(AccessAction.ENV_SET_REVEAL, AccessOutcome.GRANTED, caller, env_set_id)
        )
        return opened.content

    async def project_env_set(self, env_set_id: UUID, project_id: UUID) -> EnvSetData:
        """
        Прочитать метаданные набора проекта без расшифровки; чужой проект не подходит
        """
        env_set = await self.get(env_set_id)
        if env_set.project_id != project_id:
            raise EnvSetNotFoundError(env_set_id)
        return env_set

    async def for_worker(self, env_set_id: UUID, project_id: UUID, caller: str) -> OpenedEnvSet:
        """
        Выдать набор проекта с содержимым Execution Worker для записи в файл проекта
        """
        opened = await self._open(env_set_id)
        if opened.env_set.project_id != project_id:
            raise EnvSetNotFoundError(env_set_id)
        await self._journal.record(
            AccessRecord(AccessAction.ENV_SET_ISSUE, AccessOutcome.GRANTED, caller, env_set_id)
        )
        logger.info("Набор env %s выдан Execution Worker", env_set_id)
        return opened

    async def replace_content(
        self, env_set_id: UUID, project_id: UUID, content: str, target: str | None = None
    ) -> None:
        """
        Заменить содержимое и путь файла набора снимком проекта; чужой проект не подходит
        """
        changes = self._sealed_content(env_set_id, content)
        if target is not None:
            changes["target"] = target
        async with self._repository() as repository:
            current = await repository.get_for_update(env_set_id)
            if current is None or current.project_id != project_id:
                raise EnvSetNotFoundError(env_set_id)
            if not await repository.change(env_set_id, changes):
                raise EnvSetNotFoundError(env_set_id)

    async def delete_many(self, env_set_ids: Sequence[UUID]) -> int:
        """
        Удалить наборы и вернуть число удалённых
        """
        async with self._repository() as repository:
            return await repository.delete_many(list(dict.fromkeys(env_set_ids)))

    async def _open(self, env_set_id: UUID) -> OpenedEnvSet:
        """
        Прочитать набор и расшифровать содержимое
        """
        item = await self.get(env_set_id)
        sealed = Sealed(item.key_id, item.nonce, item.ciphertext)
        return OpenedEnvSet(item, self._cipher.open(item.id_, sealed, ENV_SET_DOMAIN))
