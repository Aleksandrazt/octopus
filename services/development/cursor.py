"""
Курсор списка проектов
"""

from uuid import UUID

from pydantic import BaseModel, TypeAdapter

from services.common.schemas.cursor import decode_cursor, encode_cursor
from services.common.schemas.page import PageKey
from services.development.contracts import ProjectData
from services.development.schema.project import ProjectSort


class InvalidProjectCursor(ValueError):
    """
    Курсор повреждён или не соответствует сортировке запроса
    """


class ProjectCursor(BaseModel):
    """
    Граница страницы проектов с сохранённым значением сортировки
    """

    id: UUID
    sort: ProjectSort | None
    value: str | None

    @classmethod
    def decode(cls, token: str, sort: ProjectSort | None) -> PageKey[UUID]:
        """
        Проверить курсор и восстановить тип значения для SQL
        """
        try:
            cursor = decode_cursor(token, cls)
            if cursor.sort != sort or (cursor.value is None) != (sort is None):
                raise InvalidProjectCursor("Курсор не соответствует сортировке запроса")
            if cursor.value is not None and "\x00" in cursor.value:
                raise ValueError("Курсор содержит недопустимый символ")
            value = (
                TypeAdapter(sort.field.value_type).validate_python(cursor.value)
                if sort is not None
                else None
            )
        except InvalidProjectCursor:
            raise
        except ValueError as exc:
            raise InvalidProjectCursor("Некорректный курсор списка проектов") from exc
        return PageKey(cursor.id, value)

    @classmethod
    def encode(cls, project: ProjectData, sort: ProjectSort | None) -> str:
        """
        Сохранить UUID и значение сортировки последнего проекта страницы
        """
        value = None
        if sort is not None:
            adapter = TypeAdapter(sort.field.value_type)
            value = adapter.dump_python(getattr(project, sort.field.value), mode="json")
        return encode_cursor(cls(id=project.id_, sort=sort, value=value))
