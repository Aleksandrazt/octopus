"""
Контракты хранилищ команд и сценариев
"""

from enum import Enum, auto
from typing import Protocol
from uuid import UUID

from pydantic import JsonValue

from services.common.schemas.task import Task, TaskState
from services.workflow.run_types import RunStatus, StepFailure
from services.workflow.scenario import ScenarioState
from services.workflow.scenario_models import Scenario


class Queue(Protocol):
    """
    Контракт публикации и чтения состояния команды
    """

    async def enqueue(self, task: Task) -> None:
        """
        Публикует команду идемпотентно
        """
        ...

    async def state(self, task_id: UUID) -> TaskState | None:
        """
        Возвращает состояние существующей команды
        """
        ...


class OutcomeClassifier(Protocol):
    """
    Интерпретирует результат обработчика и его входные данные
    """

    def classify(self, arguments: dict[str, JsonValue], outcome: TaskState) -> StepFailure | None:
        """
        Возвращает прикладную ошибку или успешный исход
        """
        ...


class DecisionVerifier(Protocol):
    """
    Проверяет допустимость решения перед записью перехода
    """

    async def verify(self, state: ScenarioState) -> None:
        """
        Отклоняет неподтверждённое решение с указанием причины
        """
        ...


class CategoryPolicy[Session](Protocol):
    """
    Подключает правила категории к общему циклу исполнения сценариев
    """

    def validate(self, scenario: Scenario) -> None:
        """
        Проверяет определение сценария
        """
        ...

    def handle_outcome(
        self,
        scenario: Scenario,
        state: ScenarioState,
        outcome: TaskState,
        failure: StepFailure | None,
    ) -> bool:
        """
        Сообщает, обработан ли исход правилами категории
        """
        ...

    async def after_transition(self, session: Session, state: ScenarioState) -> None:
        """
        Записывает эффекты перехода в открытой транзакции
        """
        ...


class Publication(Enum):
    """
    Наличие команды в журнале и состояние доставки
    """

    MISSING = auto()
    PENDING = auto()
    PUBLISHED = auto()


class TaskJournal(Protocol):
    """
    Журнал команд в открытой транзакции
    """

    async def save(self, task: Task) -> bool:
        """
        Регистрирует самостоятельную команду с проверкой повторного запроса
        """
        ...

    async def publication(self, task_id: UUID) -> Publication:
        """
        Читает состояние доставки команды
        """
        ...


class StepJournal(Protocol):
    """
    Запись команд шагов
    """

    def add_step(self, task: Task, run_id: UUID, step: str) -> None:
        """
        Записывает команду шага вместе с прогрессом запуска
        """
        ...


class TaskOutbox(Protocol):
    """
    Публикация исходящих команд
    """

    async def pending(self) -> list[Task]:
        """
        Выбирает команды для идемпотентной публикации
        """
        ...

    async def mark_published(self, task_id: UUID) -> None:
        """
        Фиксирует успешную доставку
        """
        ...


class Tasks(TaskJournal, StepJournal, TaskOutbox, Protocol):
    """
    Контракты команд, используемые общим сервисом Workflow
    """


class RunJournal(Protocol):
    """
    Снимки сценариев в открытой транзакции
    """

    async def insert(self, scenario: Scenario, state: ScenarioState) -> bool:
        """
        Регистрирует первый снимок и сообщает о создании строки
        """
        ...

    async def matches(self, run_id: UUID, scenario: Scenario) -> bool:
        """
        Сравнивает сохранённое определение по правилам JSONB
        """
        ...

    async def get(self, run_id: UUID) -> ScenarioState | None:
        """
        Читает прогресс по идентификатору запуска
        """
        ...

    async def snapshot(self, run_id: UUID) -> tuple[Scenario, ScenarioState] | None:
        """
        Читает определение и сохранённый снимок запуска
        """
        ...


class RunTransitions(Protocol):
    """
    Выбор активных запусков и атомарная запись переходов
    """

    async def claim_pending(self) -> list[tuple[Scenario, ScenarioState, bool]]:
        """
        Выбирает порцию снимков с отметкой доставки текущей команды
        """
        ...

    async def replace(
        self,
        expected_task: UUID,
        state: ScenarioState,
        *,
        expected_status: RunStatus = RunStatus.RUNNING,
    ) -> bool:
        """
        Записывает переход только для актуального назначения
        """
        ...


class Runs(RunJournal, RunTransitions, Protocol):
    """
    Контракты запусков, используемые общим сервисом Workflow
    """
