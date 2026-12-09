"""
Кодирование курсоров API
"""

from base64 import b64decode, urlsafe_b64encode
from typing import Protocol, Self
from uuid import UUID

from pydantic import BaseModel, TypeAdapter

from services.common.constant.enums import SortDirection
from services.common.schemas.page import PageKey
from services.common.schemas.sorting import SortField, SortSpec


def encode_cursor(payload: BaseModel) -> str:
    """
    Закодировать JSON курсора в строку для URL
    """
    return urlsafe_b64encode(payload.model_dump_json().encode()).decode()


def decode_cursor[PayloadT: BaseModel](token: str, schema: type[PayloadT]) -> PayloadT:
    """
    Декодировать и проверить курсор по переданной схеме
    """
    return schema.model_validate_json(b64decode(token, altchars=b"-_", validate=True))


class InvalidCursor(ValueError):
    """
    Курсор повреждён или не соответствует сортировке запроса
    """


class Identified(Protocol):
    """
    Запись списка с UUID
    """

    id_: UUID


class PageCursor(BaseModel):
    """
    Граница страницы с UUID и значением колонки сортировки
    """

    id: UUID
    field: str | None = None
    direction: SortDirection | None = None
    value: str | None = None

    @classmethod
    def decode(cls, token: str, sort: SortSpec[SortField] | None) -> PageKey[UUID]:
        """
        Проверить курсор и восстановить тип значения для SQL
        """
        try:
            cursor = decode_cursor(token, cls)
            if not cursor.matches(sort):
                raise InvalidCursor("Курсор не соответствует сортировке запроса")
            if cursor.value is not None and "\x00" in cursor.value:
                raise ValueError("Курсор содержит недопустимый символ")
            value = (
                TypeAdapter(sort.field.value_type).validate_python(cursor.value)
                if sort is not None
                else None
            )
        except InvalidCursor:
            raise
        except ValueError as exc:
            raise InvalidCursor("Некорректный курсор списка") from exc
        return PageKey(cursor.id, value)

    @classmethod
    def encode(cls, record: Identified, sort: SortSpec[SortField] | None) -> str:
        """
        Сохранить UUID и значение сортировки последней записи страницы
        """
        return encode_cursor(cls.of(record, sort))

    @classmethod
    def of(cls, record: Identified, sort: SortSpec[SortField] | None) -> Self:
        """
        Собрать курсор по записи и сортировке
        """
        if sort is None:
            return cls(id=record.id_)
        adapter = TypeAdapter(sort.field.value_type)
        value = adapter.dump_python(getattr(record, sort.field.attribute), mode="json")
        return cls(
            id=record.id_,
            field=sort.field.value,
            direction=sort.direction,
            value=None if value is None else str(value),
        )

    def matches(self, sort: SortSpec[SortField] | None) -> bool:
        """
        Сообщить, выдан ли курсор для той же сортировки
        """
        if sort is None:
            return self.field is None and self.value is None
        return (
            self.field == sort.field.value
            and self.direction == sort.direction
            and self.value is not None
        )
