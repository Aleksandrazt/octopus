"""
Модели определения сценария и результатов шагов
"""

from collections.abc import Iterator
from typing import Self
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, JsonValue, model_validator


class Command(BaseModel):
    """
    Имя шага и тип его обработчика
    """

    model_config = ConfigDict(extra="forbid")
    id: str = Field(min_length=1)
    type: str = Field(min_length=1)


class Action(Command):
    """
    Команда с явно заданными аргументами для ветки обработки ошибки
    """

    input: dict[str, JsonValue]


class ErrorStep(Action):
    """
    Шаг диагностики с необязательной паузой перед решением пользователя
    """

    on_cancel: Action | None = None


class Step(Command):
    """
    Основной шаг с необязательным обработчиком ошибки
    """

    on_error: ErrorStep | None = None

    def commands(self) -> tuple[Command, ...]:
        """
        Возвращает основной шаг, его обработчик ошибки и команду отмены при их наличии
        """
        handler = self.on_error
        if handler is None:
            return (self,)
        if handler.on_cancel is None:
            return (self, handler)
        return (self, handler, handler.on_cancel)


class LiteralStep(Step):
    """
    Шаг с явно заданными аргументами
    """

    input: dict[str, JsonValue]


class ResultStep(Step):
    """
    Шаг с аргументами из результата предыдущего шага
    """

    input_from: str


class Scenario(BaseModel):
    """
    Упорядоченный список шагов с проверенными ссылками на результаты
    """

    steps: list[LiteralStep | ResultStep] = Field(min_length=1)
    approval_step: str | None = None
    category: str | None = None

    def commands(self) -> Iterator[Command]:
        """
        Перебирает основные шаги, обработчики ошибок и команды отмены по порядку
        """
        for step in self.steps:
            yield from step.commands()

    @model_validator(mode="after")
    def validate_order(self) -> Self:
        """
        Проверяет уникальность имён и доступность источников результата
        """
        seen = set()
        names = set()
        for step in self.steps:
            for command in step.commands():
                if command.id in names:
                    raise ValueError(f"Повтор имени шага {command.id}")
                names.add(command.id)
            if isinstance(step, ResultStep) and step.input_from not in seen:
                raise ValueError(f"Шаг {step.id} ссылается на недоступный результат")
            seen.add(step.id)
        if self.approval_step is not None and self.approval_step not in seen:
            raise ValueError("Шаг ручной проверки должен быть основным шагом сценария")
        return self


class StepOutcome(BaseModel):
    """
    Сохранённый исход завершённого шага
    """

    task_id: UUID
    result: JsonValue
