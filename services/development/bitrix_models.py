"""
Типизированные модели данных Битрикс24, которые возвращает адаптер

Модели разбирают ответы REST API Битрикс24: имена полей Битрикс24 задают псевдонимы
проверки, пустые значения вида «0», «» и [] превращаются в None.
"""

from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Annotated, Any, Final

from pydantic import AwareDatetime, BaseModel, BeforeValidator, Field, field_validator

UNNAMED_FILE: Final = "файл"
# Вид файла чата Битрикс24, который можно показать картинкой
IMAGE_FILE_TYPE: Final = "image"
# Системный вид колонки личного плана, куда попадают новые задачи
NEW_STAGE_TYPE: Final = "NEW"


def _empty_as_none(value: Any) -> Any:
    """
    Превращает пустые значения Битрикс24 (пустой список, «0», пустую строку) в None
    """
    return None if value in ([], {}, "", "0", 0) else value


class BitrixRef(BaseModel):
    """
    Ссылка на пользователя или проект Битрикс24 с отображаемым именем
    """

    id: int = Field(gt=0)
    name: str = ""


def _ref_or_none(value: object) -> object:
    """
    Пустая ссылка или ссылка с id 0 означает отсутствие пользователя или проекта
    """
    if isinstance(value, dict) and _empty_as_none(value.get("id")) is None:
        return None
    return _empty_as_none(value)


OptionalRef = Annotated[BitrixRef | None, BeforeValidator(_ref_or_none)]
OptionalId = Annotated[int | None, BeforeValidator(_empty_as_none)]
OptionalTime = Annotated[AwareDatetime | None, BeforeValidator(_empty_as_none)]


def _tag_titles(value: Any) -> list[str]:
    """
    Достаёт названия тегов из ответа Битрикс24: словаря {id: {title}} или списка
    """
    if not value:
        return []
    items = value.values() if isinstance(value, dict) else value
    titles = (item.get("title") if isinstance(item, dict) else item for item in items)
    return sorted({str(title).strip() for title in titles if title and str(title).strip()})


class BitrixTask(BaseModel):
    """
    Карточка задачи с ответственным, сроком, приоритетом, проектом и состоянием
    """

    id: int = Field(gt=0)
    title: str
    description: str | None = None
    status: int | None = None
    priority: int | None = None
    deadline: OptionalTime = None
    created_at: OptionalTime = Field(None, validation_alias="createdDate")
    changed_at: OptionalTime = Field(None, validation_alias="changedDate")
    created_by: int | None = Field(None, validation_alias="createdBy")
    responsible_id: int | None = Field(None, validation_alias="responsibleId")
    group_id: OptionalId = Field(None, validation_alias="groupId")
    group: OptionalRef = None
    creator: OptionalRef = None
    responsible: OptionalRef = None
    # Названия тегов: идентификаторы у каждого проекта свои, поэтому фильтр идёт по названию
    tags: Annotated[list[str], BeforeValidator(_tag_titles)] = Field(default_factory=list)
    # Чат задачи нового формата, где лежат комментарии; в ответ API не попадает
    chat_id: OptionalId = Field(None, validation_alias="chatId", exclude=True)


class BitrixGroup(BaseModel):
    """
    Проект (рабочая группа) Битрикс24 и роль в нём владельца вебхука
    """

    id: int = Field(gt=0, validation_alias="GROUP_ID")
    name: str = Field(validation_alias="GROUP_NAME")
    # Роль sonet_group; в ответ API не попадает
    role: str = Field("", validation_alias="ROLE", exclude=True)


class PlanStage(BaseModel):
    """
    Колонка личного плана («Мой план») владельца вебхука
    """

    id: int = Field(gt=0, validation_alias="ID")
    title: str = Field("", validation_alias="TITLE")
    sort: int = Field(0, validation_alias="SORT")
    # В колонке с этим признаком Битрикс24 сам держит ещё не разложенные задачи
    unplanned: bool = Field(False, validation_alias="SYSTEM_TYPE")

    @field_validator("unplanned", mode="before")
    @classmethod
    def new_stage(cls, value: Any) -> bool:
        """
        Узнаёт колонку новых задач по её системному виду
        """
        return value == NEW_STAGE_TYPE


class BitrixFile(BaseModel):
    """
    Файл, приложенный к сообщению в чате задачи
    """

    id: int = Field(gt=0)
    name: str = Field("", validate_default=True)
    is_image: bool = Field(False, validation_alias="type")

    @field_validator("name", mode="before")
    @classmethod
    def default_name(cls, value: Any) -> Any:
        """
        Подписывает файл без имени
        """
        return value or UNNAMED_FILE

    @field_validator("is_image", mode="before")
    @classmethod
    def image_type(cls, value: Any) -> bool:
        """
        Узнаёт картинку по виду файла в чате
        """
        return value == IMAGE_FILE_TYPE


@dataclass(frozen=True, slots=True)
class FileContent:
    """
    Содержимое файла: первая часть для определения формата и поток остальных
    """

    head: bytes
    rest: AsyncIterator[bytes]


class BitrixComment(BaseModel):
    """
    Комментарий к задаче Битрикс24
    """

    id: int = Field(gt=0, validation_alias="ID")
    author_id: OptionalId = Field(None, validation_alias="AUTHOR_ID")
    author_name: str = Field("", validation_alias="AUTHOR_NAME")
    created_at: OptionalTime = Field(None, validation_alias="POST_DATE")
    text: str = Field("", validation_alias="POST_MESSAGE")
    files: list[BitrixFile] = Field(default_factory=list, validation_alias="FILES")

    @field_validator("author_name", "text", mode="before")
    @classmethod
    def none_as_empty(cls, value: Any) -> Any:
        """
        Заменяет отсутствующий текст пустой строкой
        """
        return "" if value is None else value


@dataclass(frozen=True, slots=True)
class TaskPage:
    """
    Страница задач и смещение для следующего запроса; None — страниц больше нет
    """

    items: list[BitrixTask]
    next_start: int | None
