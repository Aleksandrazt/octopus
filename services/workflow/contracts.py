"""
Контракты хранилищ команд и сценариев
"""

from enum import Enum, auto
from typing import Protocol
from uuid import UUID

from services.common.schemas.task import Task
from services.workflow.scenario import Scenario, ScenarioState


class Publication(Enum):
    """
    Наличие команды в журнале и состояние доставки
    """

    MISSING = auto()
    PENDING = auto()
    PUBLISHED = auto()


class Tasks(Protocol):
    """
    Журнал команд в открытой транзакции
    """

    async def save(self, task: Task) -> bool:
        """
        Регистрирует самостоятельную команду с проверкой повторного запроса
        """
        ...

    def add_step(self, task: Task, run_id: UUID, step: str) -> None:
        """
        Записывает команду шага вместе с прогрессом запуска
        """
        ...

    async def publication(self, task_id: UUID) -> Publication:
        """
        Читает состояние доставки команды
        """
        ...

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


class Runs(Protocol):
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

    async def claim_pending(self) -> list[tuple[Scenario, ScenarioState, bool]]:
        """
        Выбирает порцию снимков с отметкой доставки текущей команды
        """
        ...

    async def replace(self, expected_task: UUID, state: ScenarioState) -> bool:
        """
        Записывает переход только для актуального назначения
        """
        ...
