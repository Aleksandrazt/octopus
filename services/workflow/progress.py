"""
Представление прогресса сценария в JSONB
"""

from typing import Annotated
from uuid import UUID

from pydantic import AliasChoices, BaseModel, ConfigDict, Field, JsonValue

from services.workflow.run_types import (
    Decision,
    OmittedIfNone,
    PauseReason,
    ReviewDecision,
    RunStatus,
)
from services.workflow.scenario import ScenarioState
from services.workflow.scenario_models import Action, Scenario, StepOutcome


class StoredProgress(BaseModel):
    """
    Снимок запуска с поддержкой записей до появления позиции и причины паузы
    """

    model_config = ConfigDict(from_attributes=True)
    run_id: UUID
    status: RunStatus = RunStatus.RUNNING
    step: str
    task_id: UUID | None
    completed: dict[str, StepOutcome] = Field(default_factory=dict)
    error: str | None = None
    decision: OmittedIfNone[Decision] = None
    review_decision: OmittedIfNone[ReviewDecision] = None
    review_command: OmittedIfNone[Action] = None
    step_index: OmittedIfNone[Annotated[int, Field(ge=0)]] = None
    pause: OmittedIfNone[PauseReason] = None
    pause_data: OmittedIfNone[dict[str, JsonValue]] = Field(
        default=None, validation_alias=AliasChoices("pause_data", "merge")
    )

    def to_domain(self, scenario: Scenario) -> ScenarioState:
        """
        Восстанавливает позицию по имени команды, если в старом снимке её нет
        """
        index = self.step_index
        if index is None:
            for position, step in enumerate(scenario.steps):
                if any(command.id == self.step for command in step.commands()):
                    index = position
                    break
            else:
                raise ValueError(f"Не удалось восстановить позицию шага {self.step}")
        values = {name: getattr(self, name) for name in type(self).model_fields}
        return ScenarioState(**(values | {"step_index": index}))
