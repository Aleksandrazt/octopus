"""
Сценарии просмотра и повторной проверки запусков разработки
"""

from collections.abc import Callable
from dataclasses import dataclass
from typing import Final, Protocol
from uuid import UUID, uuid5

from services.common.db.transactions import Transactions
from services.common.schemas.task import Task
from services.workflow.contracts import RunJournal
from services.workflow.development_contract import (
    DEVELOPMENT_CATEGORY,
    DRAFT_STEP,
    NO_FILTER,
    REVIEW_FEEDBACK_FIELD,
    DevelopmentHistory,
    DevelopmentRunRecord,
    HistoryFilter,
    ReviewRequests,
    RunSubject,
    review_step_name,
    run_subject,
)
from services.workflow.errors import (
    DecisionConflict,
    StateUnavailable,
    WorkflowConflict,
    WorkflowRecordMissing,
)
from services.workflow.run_types import PauseReason, RunStatus
from services.workflow.scenario import ScenarioState
from services.workflow.scenario_models import Action, Scenario

REVIEW_REQUEST_PREFIX: Final = "review:"


class TransitionRecorder[Session](Protocol):
    """
    Атомарная запись перехода запуска вместе с командой и эффектами категории
    """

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
        Сохраняет переход, если запуск всё ещё ожидает указанную команду
        """
        ...


@dataclass(frozen=True, slots=True)
class DevelopmentRunService[Session]:
    """
    Выполняет операции, относящиеся к сценариям разработки
    """

    engine: Transactions[Session]
    run_repository: Callable[[Session], RunJournal]
    transitions: TransitionRecorder[Session]
    history_repository: Callable[[Session], DevelopmentHistory]
    review_repository: Callable[[Session], ReviewRequests]

    async def development_history(
        self, limit: int, offset: int, filters: HistoryFilter = NO_FILTER
    ) -> list[DevelopmentRunRecord]:
        """
        Читает страницу журнала запусков разработки с отбором
        """
        async with self.engine.transaction() as db:
            return await self.history_repository(db).history(limit, offset, filters)

    async def read_run(self, run_id: UUID) -> tuple[ScenarioState, RunSubject | None]:
        """
        Читает прогресс запуска и, для разработки, его задачу Битрикс24 одним снимком
        """
        async with self.engine.transaction() as db:
            snapshot = await self.run_repository(db).snapshot(run_id)
        if snapshot is None:
            raise WorkflowRecordMissing
        scenario, state = snapshot
        return state, run_subject(scenario)

    async def completion_description(self, run_id: UUID, pull_request_url: str) -> str:
        """
        Собирает описание закрытия из готового черновика и ссылки пользователя
        """
        async with self.engine.transaction() as db:
            _, state = await self._development_snapshot(db, run_id)
        if state.status != RunStatus.SUCCEEDED or DRAFT_STEP not in state.completed:
            raise DecisionConflict
        draft = state.completed[DRAFT_STEP].result
        description = draft.get("description") if isinstance(draft, dict) else None
        if not isinstance(description, str):
            raise StateUnavailable
        return f"{description}\n\nPR/MR: {pull_request_url}"

    async def request_review(self, run_id: UUID, request_id: UUID, feedback: str) -> UUID:
        """
        Регистрирует повторное ревью или исправление для приостановленного запуска
        """
        task_id = uuid5(run_id, f"{REVIEW_REQUEST_PREFIX}{request_id}")
        async with self.engine.transaction() as db:
            reviews = self.review_repository(db)
            if await self._resolve_existing_review(reviews, run_id, task_id, feedback):
                return task_id
            scenario, state = await self._development_snapshot(db, run_id)
            expected = state.task_id
            if state.pause != PauseReason.DEVELOPMENT_REVIEW or expected is None:
                if await reviews.matches_review(run_id, task_id, feedback):
                    return task_id
                raise DecisionConflict
            task = state.schedule_repeat(
                _review_command(scenario, state, task_id, feedback), task_id
            )
            changed = await self.transitions.persist_transition(
                db, scenario, expected, state, task, expected_status=RunStatus.WAITING_FOR_INPUT
            )
            if not changed and not await self._resolve_existing_review(
                reviews, run_id, task_id, feedback
            ):
                raise DecisionConflict
        return task_id

    async def _development_snapshot(
        self, db: Session, run_id: UUID
    ) -> tuple[Scenario, ScenarioState]:
        """
        Читает снимок запуска и скрывает запуски других категорий
        """
        snapshot = await self.run_repository(db).snapshot(run_id)
        if snapshot is None or snapshot[0].category != DEVELOPMENT_CATEGORY:
            raise WorkflowRecordMissing
        return snapshot

    @staticmethod
    async def _resolve_existing_review(
        reviews: ReviewRequests, run_id: UUID, task_id: UUID, feedback: str
    ) -> bool:
        """
        Сообщает о сохранённом повторе запроса и отклоняет запрос с другими замечаниями
        """
        match = await reviews.matches_review(run_id, task_id, feedback)
        if match is False:
            raise WorkflowConflict
        return match is True


def _review_command(
    scenario: Scenario, state: ScenarioState, task_id: UUID, feedback: str
) -> Action:
    """
    Формирует повторную команду текущего шага с замечаниями пользователя
    """
    original = scenario.steps[state.step_index]
    arguments = state.arguments(original)
    if not isinstance(arguments, dict):
        raise StateUnavailable
    return Action(
        id=review_step_name(task_id),
        type=original.type,
        input=arguments | {REVIEW_FEEDBACK_FIELD: feedback},
    )
