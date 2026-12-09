"""
Правила категории разработки и события переходов
"""

from collections.abc import Callable
from dataclasses import dataclass
from typing import Final
from uuid import UUID

from pydantic import BaseModel, Field, ValidationError

from services.common.queue_contract import ClaudeTask
from services.common.schemas.task import TaskState
from services.workflow.development_contract import REVIEW_STEP
from services.workflow.errors import InvalidScenario
from services.workflow.notifications import NotificationOutbox
from services.workflow.run_types import PauseReason, RunStatus, StepFailure
from services.workflow.scenario import ScenarioState
from services.workflow.scenario_models import LiteralStep, ResultStep, Scenario

NOTIFIED_STATUSES: Final = frozenset({RunStatus.SUCCEEDED, RunStatus.FAILED, RunStatus.CANCELLED})


class DevelopmentRunIdentity(BaseModel):
    """
    Идентификаторы для выборки запущенного сценария разработки
    """

    project_id: UUID
    bitrix_task_id: int = Field(gt=0)


@dataclass(frozen=True, slots=True)
class DevelopmentCategory[Session]:
    """
    Настраивает валидацию, повторную проверку и уведомления разработки
    """

    outbox: Callable[[Session], NotificationOutbox] | None = None

    def validate(self, scenario: Scenario) -> None:
        """
        Проверяет идентификаторы проекта и обязательный шаг ревью
        """
        first = scenario.steps[0]
        if not isinstance(first, LiteralStep):
            raise InvalidScenario("Первый шаг разработки должен содержать входные данные")
        try:
            DevelopmentRunIdentity.model_validate(first.input)
        except ValidationError as exc:
            raise InvalidScenario(
                "Для разработки нужны UUID проекта и номер задачи Битрикс24"
            ) from exc
        if scenario.approval_step != REVIEW_STEP or not any(
            isinstance(step, ResultStep)
            and step.id == REVIEW_STEP
            and step.type == ClaudeTask.REVIEW
            for step in scenario.steps
        ):
            raise InvalidScenario("Для разработки нужен шаг ручной проверки review")

    def handle_outcome(
        self,
        scenario: Scenario,
        state: ScenarioState,
        outcome: TaskState,
        failure: StepFailure | None,
    ) -> bool:
        """
        Возвращает неуспешное ревью к ожиданию замечаний пользователя
        """
        step = scenario.steps[state.step_index]
        if failure is None or state.step != scenario.approval_step or step.on_error is not None:
            return False
        state.pause_review(scenario, outcome, failure)
        return True

    async def after_transition(self, session: Session, state: ScenarioState) -> None:
        """
        Ставит событие в очередь только для настроенного канала доставки
        """
        if self.outbox is not None and (
            state.status in NOTIFIED_STATUSES or state.pause == PauseReason.DEVELOPMENT_REVIEW
        ):
            await self.outbox(session).enqueue(state.run_id, state.status.value)
