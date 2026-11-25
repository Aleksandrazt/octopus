"""
Сценарии регистрации, публикации и исполнения команд Workflow
"""

from dataclasses import dataclass
from typing import Protocol
from uuid import UUID

from services.common.constant.enums import TaskStatus
from services.common.db.engine import DatabaseEngine
from services.common.schemas.task import AcceptedTask, Task, TaskInput, TaskState
from services.workflow.repository import Publication, TaskRepository
from services.workflow.scenario import AcceptedRun, Scenario, ScenarioState
from services.workflow.scenario_repository import ScenarioRepository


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


@dataclass
class WorkflowService:
    """
    Управляет транзакциями команд и сценариев
    """

    engine: DatabaseEngine
    queue: Queue

    async def submit(self, task_id: UUID, body: TaskInput) -> AcceptedTask:
        """
        Регистрирует самостоятельную команду
        """
        async with self.engine.transaction() as db:
            if not await TaskRepository(db).save(Task(id=task_id, **body.model_dump())):
                raise TaskConflict
        return AcceptedTask(id=task_id)

    async def state(self, task_id: UUID) -> TaskState:
        """
        Возвращает прогресс задачи с учётом состояния доставки
        """
        async with self.engine.transaction() as db:
            delivery = await TaskRepository(db).publication(task_id)
        if delivery is Publication.MISSING:
            raise TaskMissing
        state = await self.queue.state(task_id)
        if state is not None:
            return state
        if delivery is Publication.PUBLISHED:
            raise StateUnavailable
        return TaskState(id=task_id, status=TaskStatus.QUEUED)

    async def start(self, run_id: UUID, scenario: Scenario) -> AcceptedRun:
        """
        Создаёт запуск и первую команду в одной транзакции
        """
        state = ScenarioState(run_id=run_id, step=scenario.steps[0].id, task_id=None)
        task = state.schedule(scenario)
        assert task is not None  # Первый шаг по схеме всегда содержит явный input
        async with self.engine.transaction() as db:
            runs = ScenarioRepository(db)
            if await runs.insert(scenario, state):
                TaskRepository(db).add_step(task, run_id, state.step)
            elif not await runs.matches(run_id, scenario):
                raise TaskConflict
        return AcceptedRun(run_id=run_id)

    async def read_run(self, run_id: UUID) -> ScenarioState:
        """
        Читает сохранённый прогресс сценария
        """
        async with self.engine.transaction() as db:
            state = await ScenarioRepository(db).get(run_id)
        if state is None:
            raise TaskMissing
        return state

    async def publish(self) -> None:
        """
        Публикует порцию команд вне транзакции PostgreSQL
        """
        async with self.engine.transaction() as db:
            tasks = await TaskRepository(db).pending()
        for task in tasks:
            await self.queue.enqueue(task)
            async with self.engine.transaction() as db:
                await TaskRepository(db).mark_published(task.id)

    async def advance(self) -> None:
        """
        Проверяет результаты вне транзакции и применяет переход к актуальному шагу
        """
        async with self.engine.transaction() as db:
            snapshots = await ScenarioRepository(db).pending()
        for scenario, state, published in snapshots:
            expected = state.task_id
            assert expected is not None  # У активного запуска всегда есть назначенный шаг
            outcome = await self.queue.state(expected)
            if outcome is None and published:
                outcome = TaskState(
                    id=expected,
                    status=TaskStatus.FAILED,
                    error="Состояние опубликованной команды потеряно",
                )
            if outcome is None or outcome.status not in (TaskStatus.SUCCEEDED, TaskStatus.FAILED):
                continue
            task = state.advance(scenario, outcome)
            async with self.engine.transaction() as db:
                changed = await ScenarioRepository(db).replace(expected, state)
                if changed and task is not None:
                    TaskRepository(db).add_step(task, state.run_id, state.step)


class TaskConflict(Exception):
    """
    Идентификатор уже закреплён за другой командой
    """


class TaskMissing(Exception):
    """
    Запуск с таким идентификатором отсутствует
    """


class StateUnavailable(Exception):
    """
    Состояние опубликованной команды недоступно
    """
