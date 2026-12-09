"""
Правила подтверждения для известных причин паузы
"""

from dataclasses import dataclass
from typing import Protocol

from services.common.schemas.task import Task
from services.workflow.contracts import DecisionVerifier
from services.workflow.errors import DecisionConflict, VerificationUnavailable
from services.workflow.run_types import Decision, PauseReason, RunStatus
from services.workflow.scenario import ScenarioState
from services.workflow.scenario_models import Scenario


class PausePolicy(Protocol):
    """
    Применяет решение пользователя к запуску в состоянии ожидания
    """

    async def apply(
        self, scenario: Scenario, state: ScenarioState, decision: Decision
    ) -> Task | None:
        """
        Проверяет решение и возвращает возможную следующую команду
        """
        ...


@dataclass(frozen=True, slots=True)
class FailurePause:
    """
    Обрабатывает ручное восстановление или отмену после ошибки
    """

    verifier: DecisionVerifier | None = None
    verification_required: bool = False

    async def apply(
        self, scenario: Scenario, state: ScenarioState, decision: Decision
    ) -> Task | None:
        """
        Подтверждает восстановление или назначает команду отмены
        """
        if decision == Decision.RESOLVED:
            if self.verifier is not None:
                await self.verifier.verify(state)
            elif self.verification_required:
                raise VerificationUnavailable("Проверка для причины паузы не настроена")
            state.decision = decision
            state.status = RunStatus.RECOVERED
            return None
        if decision != Decision.CANCEL:
            raise DecisionConflict
        step = scenario.steps[state.step_index]
        if step.on_error is None or step.on_error.on_cancel is None:
            raise DecisionConflict
        state.decision = decision
        state.status = RunStatus.RUNNING
        return state.schedule_step(step.on_error.on_cancel)


class ApprovalPause:
    """
    Обрабатывает ручное одобрение результата шага или прекращение сценария
    """

    async def apply(
        self, scenario: Scenario, state: ScenarioState, decision: Decision
    ) -> Task | None:
        """
        После одобрения продолжает сценарий с очередного шага
        """
        if decision == Decision.CANCEL:
            state.review_decision = Decision.CANCEL
            state.pause = None
            state.status = RunStatus.CANCELLED
            return None
        if decision != Decision.APPROVE or state.error is not None:
            raise DecisionConflict
        state.review_decision = Decision.APPROVE
        state.pause = None
        return state.finish_step(scenario)


def pause_policies(
    merge_verifier: DecisionVerifier | None = None,
) -> dict[PauseReason, PausePolicy]:
    """
    Собирает правила подтверждения для всех известных причин паузы
    """
    return {
        PauseReason.MANUAL_ACTION: FailurePause(),
        PauseReason.MERGE_CONFLICT: FailurePause(merge_verifier, verification_required=True),
        PauseReason.DEVELOPMENT_REVIEW: ApprovalPause(),
    }


def fallback_pause_policy(reason: PauseReason) -> PausePolicy:
    """
    Возвращает правило для причины без настройки: подтверждение без проверки запрещено
    """
    return FailurePause(verification_required=reason != PauseReason.MANUAL_ACTION)
