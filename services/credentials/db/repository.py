"""
Операции с зашифрованными записями в PostgreSQL
"""

from collections.abc import Collection, Sequence
from typing import Final, override
from uuid import UUID

from sqlalchemy import ColumnElement, Select, Text, cast, func, or_, select
from sqlalchemy.dialects.postgresql import JSONPATH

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


# Все значения объектов [{"name": ..., "value": ...}]: и названия, и значения полей
FIELD_TEXTS_PATH: Final = "$[*].*"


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

    async def matching(
        self, key: str | None, name: str, group: str | None, skip: Collection[UUID] = ()
    ) -> Secret | None:
        """
        Найти запись по машинному ключу, а без ключа — запись без ключа с тем же названием в группе

        Записи из skip пропускаются, чтобы одноимённые строки файла не попадали в одну запись.
        """
        if key is not None:
            return await self.by_key(key)
        statement = (
            select(self.table)
            .where(
                self.table.key.is_(None),
                self.table.name == name,
                self.table.group.is_not_distinct_from(group),
                self.table.id_.not_in(skip),
            )
            .order_by(self.table.created_at, self.table.id_)
            .limit(1)
        )
        return await self._session.scalar(statement)

    async def groups(self) -> Sequence[tuple[str, int]]:
        """
        Посчитать записи в каждой группе, записи без группы не учитываются
        """
        statement = (
            select(self.table.group, func.count())
            .where(self.table.group.is_not(None))
            .group_by(self.table.group)
            .order_by(self.table.group)
        )
        return [(name, count) for name, count in await self._session.execute(statement)]

    async def all_secrets(self) -> Sequence[Secret]:
        """
        Прочитать все записи: сначала без группы, затем по группам и названиям

        Одноимённые записи идут по дате создания, в том же порядке, в каком их
        сопоставляет matching, поэтому выгрузка и загрузка не меняют значения местами.
        """
        statement = select(self.table).order_by(
            self.table.group.nulls_first(), self.table.name, self.table.created_at, self.table.id_
        )
        return (await self._session.scalars(statement)).all()

    def _field_texts(self) -> ColumnElement[str]:
        """
        Названия и значения доп. полей одной строкой, без служебных ключей JSON
        """
        return cast(
            func.jsonb_path_query_array(self.table.fields, cast(FIELD_TEXTS_PATH, JSONPATH)), Text
        )

    @override
    def _apply_filters(self, statement: Select[Secret], filters: SecretFilter) -> Select[Secret]:
        """
        Искать подстроку в названии, логине, адресе, источнике и доп. полях;
        отбирать по виду, группе и ключу
        """
        if filters.search is not None:
            pattern = contains_pattern(filters.search)
            statement = statement.where(
                or_(
                    *(
                        column.ilike(pattern, escape=LIKE_ESCAPE)
                        for column in (
                            self.table.name,
                            self.table.username,
                            self.table.url,
                            self.table.source,
                            self._field_texts(),
                        )
                    )
                )
            )
        if filters.kind is not None:
            statement = statement.where(self.table.kind == filters.kind)
        if filters.group is not None:
            statement = statement.where(self.table.group == filters.group)
        if filters.key is not None:
            statement = statement.where(self.table.key == filters.key)
        return statement
