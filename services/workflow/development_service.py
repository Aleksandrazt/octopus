"""
Сценарии просмотра и повторной проверки запусков разработки
"""

from collections.abc import Callable
from dataclasses import dataclass
from uuid import UUID, uuid5

from services.common.schemas.task import AcceptedTask
from services.workflow.development_contract import (
    DEVELOPMENT_CATEGORY,
    DRAFT_STEP,
    DevelopmentHistory,
    DevelopmentRunRecord,
    ReviewRequests,
    review_step_name,
)
from services.workflow.errors import (
    DecisionConflict,
    StateUnavailable,
    WorkflowConflict,
    WorkflowRecordMissing,
)
from services.workflow.run_types import PauseReason, RunStatus
from services.workflow.scenario_models import Action
from services.workflow.service import WorkflowService


@dataclass
class DevelopmentRunService[Session]:
    """
    Выполняет операции, относящиеся к сценариям разработки
    """

    workflow: WorkflowService[Session]
    history_repository: Callable[[Session], DevelopmentHistory]
    review_repository: Callable[[Session], ReviewRequests]

    async def development_history(self, limit: int, offset: int) -> list[DevelopmentRunRecord]:
        """
        Читает страницу журнала запусков разработки
        """
        async with self.workflow.engine.transaction() as db:
            return await self.history_repository(db).history(limit, offset)

    async def completion_description(self, run_id: UUID, pull_request_url: str) -> str:
        """
        Собирает описание закрытия из готового черновика и ссылки пользователя
        """
        async with self.workflow.engine.transaction() as db:
            snapshot = await self.workflow.scenario_repository(db).snapshot(run_id)
        if snapshot is None or snapshot[0].category != DEVELOPMENT_CATEGORY:
            raise WorkflowRecordMissing
        state = snapshot[1]
        if state.status != RunStatus.SUCCEEDED or DRAFT_STEP not in state.completed:
            raise DecisionConflict
        draft = state.completed[DRAFT_STEP].result
        description = draft.get("description") if isinstance(draft, dict) else None
        if not isinstance(description, str):
            raise StateUnavailable
        return f"{description}\n\nPR/MR: {pull_request_url}"

    async def request_review(self, run_id: UUID, request_id: UUID, feedback: str) -> AcceptedTask:
        """
        Регистрирует повторное ревью или исправление для приостановленного запуска
        """
        task_id = uuid5(run_id, f"review:{request_id}")
        async with self.workflow.engine.transaction() as db:
            tasks = self.review_repository(db)
            match = await tasks.matches_review(run_id, task_id, feedback)
            if match is not None:
                if not match:
                    raise WorkflowConflict
                return AcceptedTask(id=task_id)
            runs = self.workflow.scenario_repository(db)
            snapshot = await runs.snapshot(run_id)
            if snapshot is None or snapshot[0].category != DEVELOPMENT_CATEGORY:
                raise WorkflowRecordMissing
            scenario, state = snapshot
            expected = state.task_id
            if state.pause != PauseReason.DEVELOPMENT_REVIEW or expected is None:
                if await tasks.matches_review(run_id, task_id, feedback):
                    return AcceptedTask(id=task_id)
                raise DecisionConflict
            original = scenario.steps[state.step_index]
            arguments = state.arguments(original)
            if not isinstance(arguments, dict):
                raise StateUnavailable
            command = Action(
                id=review_step_name(task_id),
                type=original.type,
                input=arguments | {"review_feedback": feedback},
            )
            task = state.schedule_repeat(command, task_id)
            changed = await self.workflow.persist_transition(
                db, scenario, expected, state, task, expected_status=RunStatus.WAITING_FOR_INPUT
            )
            if not changed:
                match = await tasks.matches_review(run_id, task_id, feedback)
                if match is False:
                    raise WorkflowConflict
                if match is None:
                    raise DecisionConflict
        return AcceptedTask(id=task_id)
