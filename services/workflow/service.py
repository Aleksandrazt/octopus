"""
Сценарии регистрации, публикации и исполнения команд Workflow
"""

from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from typing import Final
from uuid import UUID

from pydantic import JsonValue

from services.common.constant.enums import TaskStatus
from services.common.db.transactions import Transactions
from services.common.queue_contract import WorkerTask
from services.common.schemas.task import (
    CONFIRMED_TASKS,
    Task,
    TaskInput,
    TaskState,
    check_confirmation,
)
from services.workflow.contracts import (
    OutcomeClassifier,
    Publication,
    Queue,
    Runs,
    Tasks,
)
from services.workflow.errors import (
    DecisionConflict,
    InvalidScenario,
    StateUnavailable,
    WorkflowConflict,
    WorkflowRecordMissing,
)
from services.workflow.pause_policy import PausePolicy, fallback_pause_policy, pause_policies
from services.workflow.run_types import Decision, PauseReason, RunStatus, StepFailure
from services.workflow.scenario import ScenarioState
from services.workflow.scenario_models import Action, Command, LiteralStep, Scenario

LOST_STATE_ERROR: Final = "Состояние опубликованной команды потеряно"
FINISHED_STATUSES: Final = frozenset({TaskStatus.SUCCEEDED, TaskStatus.FAILED})
WORKER_TASKS: Final = frozenset(WorkerTask)


def check_command(command: Command) -> None:
    """
    Пропускает в новый сценарий только команды Worker с явным подтверждением записи

    Аргументы команды записи нельзя брать из результата другого шага: подтверждение
    должно быть в определении сценария, присланном пользователем.
    """
    if command.type not in WORKER_TASKS:
        raise InvalidScenario(f"Неизвестный тип задачи {command.type} в шаге {command.id}")
    if command.type not in CONFIRMED_TASKS:
        return
    if not isinstance(command, LiteralStep | Action):
        raise InvalidScenario(f"Шаг записи {command.id} должен задавать аргументы явно")
    try:
        check_confirmation(command.type, command.input)
    except ValueError as error:
        raise InvalidScenario(f"Шаг {command.id}: {error}") from error


@dataclass(frozen=True, slots=True)
class WorkflowService[Session]:
    """
    Управляет транзакциями команд и сценариев
    """

    engine: Transactions[Session]
    queue: Queue
    task_repository: Callable[[Session], Tasks]
    scenario_repository: Callable[[Session], Runs]
    classifiers: Mapping[str, OutcomeClassifier] = field(default_factory=dict)
    pause_policies: Mapping[PauseReason, PausePolicy] = field(default_factory=pause_policies)

    async def submit(self, task_id: UUID, body: TaskInput) -> UUID:
        """
        Регистрирует самостоятельную команду
        """
        async with self.engine.transaction() as db:
            task = Task(id=task_id, **body.model_dump(mode="json"))
            if not await self.task_repository(db).save(task):
                raise WorkflowConflict
        return task_id

    async def state(self, task_id: UUID) -> TaskState:
        """
        Возвращает прогресс задачи с учётом состояния доставки
        """
        async with self.engine.transaction() as db:
            delivery = await self.task_repository(db).publication(task_id)
        if delivery is Publication.MISSING:
            raise WorkflowRecordMissing
        state = await self.queue.state(task_id)
        if state is not None:
            return state
        if delivery is Publication.PUBLISHED:
            raise StateUnavailable
        return TaskState(id=task_id, status=TaskStatus.QUEUED)

    async def start(self, run_id: UUID, scenario: Scenario) -> UUID:
        """
        Создаёт запуск и первую команду в одной транзакции
        """
        if scenario.category is not None:
            raise InvalidScenario("Неизвестная категория сценария")
        for command in scenario.commands():
            check_command(command)
        state = ScenarioState(run_id=run_id, step=scenario.steps[0].id, task_id=None)
        task = state.schedule(scenario)
        if task is None:
            raise InvalidScenario("Не удалось назначить первый шаг сценария")
        async with self.engine.transaction() as db:
            runs = self.scenario_repository(db)
            if await runs.insert(scenario, state):
                self.task_repository(db).add_step(task, run_id, state.step)
            elif not await runs.matches(run_id, scenario):
                raise WorkflowConflict
        return run_id

    async def read_run(self, run_id: UUID) -> ScenarioState:
        """
        Читает сохранённый прогресс сценария
        """
        async with self.engine.transaction() as db:
            state = await self.scenario_repository(db).get(run_id)
        if state is None:
            raise WorkflowRecordMissing
        return state

    async def decide(self, run_id: UUID, decision: Decision) -> ScenarioState:
        """
        Записывает решение и возможную команду отмены в одной транзакции
        """
        async with self.engine.transaction() as db:
            snapshot = await self.scenario_repository(db).snapshot(run_id)
        if snapshot is None:
            raise WorkflowRecordMissing
        scenario, state = snapshot
        if decision in (state.decision, state.review_decision):
            return state
        expected = state.task_id
        if state.status != RunStatus.WAITING_FOR_INPUT or expected is None:
            raise DecisionConflict
        reason = state.pause or self.restore_pause(scenario, state, expected)
        state.pause = reason
        policy = self.pause_policies.get(reason) or fallback_pause_policy(reason)
        task = await policy.apply(scenario, state, decision)
        async with self.engine.transaction() as db:
            changed = await self.persist_transition(
                db, expected, state, task, expected_status=RunStatus.WAITING_FOR_INPUT
            )
        if changed:
            return state
        current = await self.read_run(run_id)
        if current.decision == decision or current.review_decision == decision:
            return current
        raise DecisionConflict

    def restore_pause(
        self, scenario: Scenario, state: ScenarioState, expected: UUID
    ) -> PauseReason:
        """
        Восстанавливает причину ожидания для снимков старого формата
        """
        origin = scenario.steps[state.step_index]
        outcome = TaskState(id=expected, status=TaskStatus.FAILED, error=state.error)
        failure = self.classify(origin.type, state.arguments(origin), outcome)
        return failure.pause if failure else PauseReason.MANUAL_ACTION

    async def persist_transition(
        self,
        db: Session,
        expected: UUID,
        state: ScenarioState,
        task: Task | None,
        *,
        expected_status: RunStatus = RunStatus.RUNNING,
    ) -> bool:
        """
        Сохраняет переход и следующую команду в одной транзакции
        """
        if not await self.scenario_repository(db).replace(
            expected, state, expected_status=expected_status
        ):
            return False
        if task is not None:
            self.task_repository(db).add_step(task, state.run_id, state.step)
        return True

    def classify(
        self, task_type: str, arguments: JsonValue, outcome: TaskState
    ) -> StepFailure | None:
        """
        Направляет исход в зарегистрированную политику обработчика
        """
        classifier = self.classifiers.get(task_type)
        if classifier is None or not isinstance(arguments, dict):
            return None
        return classifier.classify(arguments, outcome)

    async def publish(self) -> None:
        """
        Публикует порцию команд вне транзакции PostgreSQL
        """
        async with self.engine.transaction() as db:
            tasks = await self.task_repository(db).pending()
        for task in tasks:
            await self.queue.enqueue(task)
            async with self.engine.transaction() as db:
                await self.task_repository(db).mark_published(task.id)

    async def advance(self) -> None:
        """
        Проверяет результаты вне транзакции и применяет переход к актуальному шагу
        """
        async with self.engine.transaction() as db:
            snapshots = await self.scenario_repository(db).claim_pending()
        for scenario, state, published in snapshots:
            expected = state.task_id
            if expected is None:
                continue
            outcome = await self._finished_outcome(expected, published)
            if outcome is None:
                continue
            task = self._apply_outcome(scenario, state, outcome)
            async with self.engine.transaction() as db:
                await self.persist_transition(db, expected, state, task)

    async def _finished_outcome(self, task_id: UUID, published: bool) -> TaskState | None:
        """
        Возвращает терминальный исход команды или ошибку потери состояния опубликованной команды
        """
        outcome = await self.queue.state(task_id)
        if outcome is None and published:
            return TaskState(id=task_id, status=TaskStatus.FAILED, error=LOST_STATE_ERROR)
        if outcome is None or outcome.status not in FINISHED_STATUSES:
            return None
        return outcome

    def _apply_outcome(
        self, scenario: Scenario, state: ScenarioState, outcome: TaskState
    ) -> Task | None:
        """
        Применяет исход через общий переход сценария
        """
        command = state.current_command(scenario)
        failure = self.classify(
            command.type, state.arguments(command), outcome
        ) or StepFailure.from_outcome(outcome)
        return state.advance(scenario, outcome, failure)
