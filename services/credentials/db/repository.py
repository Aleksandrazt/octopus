"""
Операции с зашифрованными записями в PostgreSQL
"""

from typing import override
from uuid import UUID

from sqlalchemy import Select, or_, select

from services.common.db.repository import Repository
from services.credentials.models.secret import Secret
from services.credentials.schema.secret import SecretFilter, StoredSecret, StoredUpdate

LIKE_ESCAPE = "\\"


def contains_pattern(text: str) -> str:
    """
    Построить шаблон ILIKE, экранировав служебные символы
    """
    escaped = text.replace(LIKE_ESCAPE, LIKE_ESCAPE * 2).replace("%", r"\%").replace("_", r"\_")
    return f"%{escaped}%"


class SecretRepository(Repository[Secret, UUID, StoredSecret, StoredUpdate, SecretFilter]):
    """
    Репозиторий записей Credentials
    """

    table = Secret

    async def by_key(self, key: str) -> Secret | None:
        """
        Найти запись по машинному ключу
        """
        return await self._session.scalar(select(self.table).where(self.table.key == key))

    @override
    def _apply_filters(self, statement: Select[Secret], filters: SecretFilter) -> Select[Secret]:
        """
        Искать подстроку в названии, логине и адресе, отбирать по виду и ключу
        """
        if filters.search is not None:
            pattern = contains_pattern(filters.search)
            statement = statement.where(
                or_(
                    *(
                        column.ilike(pattern, escape=LIKE_ESCAPE)
                        for column in (self.table.name, self.table.username, self.table.url)
                    )
                )
            )
        if filters.kind is not None:
            statement = statement.where(self.table.kind == filters.kind)
        if filters.key is not None:
            statement = statement.where(self.table.key == filters.key)
        return statement
