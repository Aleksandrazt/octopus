"""
Операции с наборами переменных окружения в PostgreSQL
"""

from collections.abc import Mapping, Sequence
from uuid import UUID

from pydantic import BaseModel
from sqlalchemy import select, update

from services.common.db.repository import Repository
from services.credentials.models.env_set import EnvSet


class EnvSetRepository(Repository[EnvSet, UUID, BaseModel, BaseModel, BaseModel]):
    """
    Репозиторий наборов env проектов

    Чтение и удаление по UUID наследуются; запись идёт готовыми полями, потому что
    содержимое шифрует сервис.
    """

    table = EnvSet

    async def add(self, values: Mapping[str, object]) -> None:
        """
        Сохранить новый набор; нарушение уникальности названия поднимается из flush
        """
        self._session.add(EnvSet(**values))
        await self._session.flush()

    async def get_for_update(self, env_set_id: UUID) -> EnvSet | None:
        """
        Прочитать набор и заблокировать строку до конца транзакции
        """
        return await self._session.get(EnvSet, env_set_id, with_for_update=True)

    async def list(self, project_id: UUID | None) -> Sequence[EnvSet]:
        """
        Перечислить наборы проекта или все наборы по названию
        """
        statement = select(EnvSet).order_by(EnvSet.name, EnvSet.id_)
        if project_id is not None:
            statement = statement.where(EnvSet.project_id == project_id)
        return (await self._session.scalars(statement)).all()

    async def change(self, env_set_id: UUID, values: Mapping[str, object]) -> bool:
        """
        Обновить поля набора и сообщить, существовал ли он
        """
        statement = (
            update(EnvSet).where(EnvSet.id_ == env_set_id).values(**values).returning(EnvSet.id_)
        )
        return (await self._session.scalar(statement)) is not None
