"""
Публичный контракт чтения задач Битрикс24
"""

from typing import Self

from pydantic import AwareDatetime, BaseModel, Field, model_validator


class TaskQuery(BaseModel):
    """
    Фильтры срока и смещение страницы задач
    """

    deadline_from: AwareDatetime | None = None
    deadline_to: AwareDatetime | None = None
    start: int = Field(0, ge=0)

    @model_validator(mode="after")
    def validate_deadlines(self) -> Self:
        """
        Проверяет порядок границ диапазона сроков
        """
        if self.deadline_from and self.deadline_to and self.deadline_from > self.deadline_to:
            raise ValueError("deadline_from должен быть не позже deadline_to")
        return self


class BitrixTask(BaseModel):
    """
    Карточка задачи с ответственным, сроком и состоянием
    """

    id: int = Field(gt=0)
    title: str
    description: str | None = None
    status: int | None = None
    deadline: AwareDatetime | None = None
    created_by: int | None = Field(None, validation_alias="createdBy")
    responsible_id: int | None = Field(None, validation_alias="responsibleId")


class BitrixTaskPage(BaseModel):
    """
    Страница задач и смещение для следующего запроса
    """

    items: list[BitrixTask]
    next_start: int | None = Field(None, ge=0)
