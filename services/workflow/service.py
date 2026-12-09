"""
Сценарии регистрации, публикации и исполнения команд Workflow
"""

from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from uuid import UUID

from pydantic import JsonValue

from services.common.constant.enums import TaskStatus
from services.common.db.transactions import Transactions
from services.common.schemas.task import AcceptedTask, Task, TaskInput, TaskState
from services.workflow.contracts import (
    CategoryPolicy,
    DecisionVerifier,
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
from services.workflow.pause_policy import ApprovalPause, FailurePause, PausePolicy
from services.workflow.run_types import Decision, PauseReason, RunStatus, StepFailure
from services.workflow.scenario import ScenarioState
from services.workflow.scenario_models import AcceptedRun, Scenario


@dataclass
class WorkflowService[Session]:
    """
    Управляет транзакциями команд и сценариев
    """

    engine: Transactions[Session]
    queue: Queue
    task_repository: Callable[[Session], Tasks]
    scenario_repository: Callable[[Session], Runs]
    classifiers: Mapping[str, OutcomeClassifier] = field(default_factory=dict)
    verifiers: Mapping[PauseReason, DecisionVerifier] = field(default_factory=dict)
    pause_policies: Mapping[PauseReason, PausePolicy] = field(
        default_factory=lambda: {PauseReason.DEVELOPMENT_REVIEW: ApprovalPause()}
    )
    category_policies: Mapping[str | None, CategoryPolicy[Session]] = field(default_factory=dict)

    async def submit(self, task_id: UUID, body: TaskInput) -> AcceptedTask:
        """
        Регистрирует самостоятельную команду
        """
        async with self.engine.transaction() as db:
            if not await self.task_repository(db).save(Task(id=task_id, **body.model_dump())):
                raise WorkflowConflict
        return AcceptedTask(id=task_id)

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

    async def start(self, run_id: UUID, scenario: Scenario) -> AcceptedRun:
        """
        Создаёт запуск и первую команду в одной транзакции
        """
        if scenario.category is not None:
            policy = self.category_policies.get(scenario.category)
            if policy is None:
                raise InvalidScenario("Неизвестная категория сценария")
            policy.validate(scenario)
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
        return AcceptedRun(run_id=run_id)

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
        policy = self.pause_policies.get(reason)
        if policy is None:
            policy = FailurePause(
                self.verifiers.get(reason),
                verification_required=reason != PauseReason.MANUAL_ACTION,
            )
        task = await policy.apply(scenario, state, decision)
        async with self.engine.transaction() as db:
            changed = await self.persist_transition(
                db, scenario, expected, state, task, expected_status=RunStatus.WAITING_FOR_INPUT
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
        scenario: Scenario,
        expected: UUID,
        state: ScenarioState,
        task: Task | None,
        *,
        expected_status: RunStatus = RunStatus.RUNNING,
    ) -> bool:
        """
        Сохраняет переход, команду и эффекты политики в одной транзакции
        """
        if not await self.scenario_repository(db).replace(
            expected, state, expected_status=expected_status
        ):
            return False
        if task is not None:
            self.task_repository(db).add_step(task, state.run_id, state.step)
        policy = self.category_policies.get(scenario.category)
        if policy is not None:
            await policy.after_transition(db, state)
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
            outcome = await self.queue.state(expected)
            if outcome is None and published:
                outcome = TaskState(
                    id=expected,
                    status=TaskStatus.FAILED,
                    error="Состояние опубликованной команды потеряно",
                )
            if outcome is None or outcome.status not in (TaskStatus.SUCCEEDED, TaskStatus.FAILED):
                continue
            command = state.current_command(scenario)
            failure = self.classify(command.type, state.arguments(command), outcome)
            if failure is None and outcome.status == TaskStatus.FAILED:
                failure = StepFailure(outcome.error or "Ошибка выполнения шага")
            policy = self.category_policies.get(scenario.category)
            task = None
            if policy is None or not policy.handle_outcome(scenario, state, outcome, failure):
                task = state.advance(scenario, outcome, failure)
            async with self.engine.transaction() as db:
                await self.persist_transition(db, scenario, expected, state, task)
