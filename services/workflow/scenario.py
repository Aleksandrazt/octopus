"""
Определение линейного сценария и переходы между шагами
"""

from dataclasses import dataclass, field
from typing import Self
from uuid import UUID, uuid4

from pydantic import BaseModel, ConfigDict, Field, JsonValue, model_validator

from services.common.constant.enums import TaskStatus
from services.common.schemas.task import Task, TaskState


class Step(BaseModel):
    """
    Имя шага и тип его обработчика
    """

    model_config = ConfigDict(extra="forbid")
    id: str = Field(min_length=1)
    type: str = Field(min_length=1)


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

    @model_validator(mode="after")
    def validate_order(self) -> Self:
        """
        Проверяет уникальность имён и доступность источников результата
        """
        seen = set()
        for step in self.steps:
            if step.id in seen:
                raise ValueError(f"Повтор имени шага {step.id}")
            if isinstance(step, ResultStep) and step.input_from not in seen:
                raise ValueError(f"Шаг {step.id} ссылается на недоступный результат")
            seen.add(step.id)
        return self


class StepOutcome(BaseModel):
    """
    Сохранённый исход завершённого шага
    """

    task_id: UUID
    result: JsonValue


class AcceptedRun(BaseModel):
    """
    Идентификатор принятого сценария
    """

    run_id: UUID


@dataclass
class ScenarioState:
    """
    Доменное состояние запуска и его переходы
    """

    run_id: UUID
    step: str
    task_id: UUID | None
    status: TaskStatus = TaskStatus.RUNNING
    completed: dict[str, StepOutcome] = field(default_factory=dict)
    error: str | None = None

    def schedule(self, scenario: Scenario) -> Task | None:
        """
        Подставляет аргументы следующего шага и формирует команду
        """
        step = scenario.steps[len(self.completed)]
        self.step = step.id
        arguments = (
            step.input if isinstance(step, LiteralStep) else self.completed[step.input_from].result
        )
        if not isinstance(arguments, dict):
            self.status = TaskStatus.FAILED
            self.task_id = None
            self.error = f"Для шага {step.id} нужен результат в виде JSON-объекта"
            return
        task = Task(id=uuid4(), type=step.type, input=arguments)
        self.task_id = task.id
        return task

    def advance(self, scenario: Scenario, outcome: TaskState) -> Task | None:
        """
        Применяет терминальный исход и выбирает следующий шаг
        """
        if outcome.status == TaskStatus.FAILED:
            self.status = TaskStatus.FAILED
            self.error = outcome.error
            return None
        self.completed[self.step] = StepOutcome(task_id=outcome.id, result=outcome.result)
        if len(self.completed) == len(scenario.steps):
            self.status = TaskStatus.SUCCEEDED
            return None
        return self.schedule(scenario)
