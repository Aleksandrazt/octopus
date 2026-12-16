"""
Операции с наборами переменных окружения в PostgreSQL
"""

from collections.abc import Mapping, Sequence
from uuid import UUID

from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from services.credentials.models.env_set import EnvSet


class EnvSetRepository:
    """
    Репозиторий наборов env проектов
    """

    def __init__(self, session: AsyncSession) -> None:
        """
        Сохранить сессию текущей транзакции
        """
        self._session = session

    async def add(self, values: Mapping[str, object]) -> None:
        """
        Сохранить новый набор; нарушение уникальности названия поднимается из flush
        """
        self._session.add(EnvSet(**values))
        await self._session.flush()

    async def get(self, env_set_id: UUID) -> EnvSet | None:
        """
        Прочитать набор по идентификатору
        """
        return await self._session.get(EnvSet, env_set_id)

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

    async def delete_many(self, env_set_ids: Sequence[UUID]) -> int:
        """
        Удалить наборы и вернуть число удалённых
        """
        if not env_set_ids:
            return 0
        statement = delete(EnvSet).where(EnvSet.id_.in_(env_set_ids)).returning(EnvSet.id_)
        return len((await self._session.scalars(statement)).all())
