"""
Представление прогресса сценария в JSONB
"""

from uuid import UUID

from pydantic import AliasChoices, BaseModel, ConfigDict, Field, JsonValue

from services.workflow.run_types import Decision, PauseReason, ReviewDecision, RunStatus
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
    decision: Decision | None = Field(default=None, exclude_if=lambda value: value is None)
    review_decision: ReviewDecision | None = Field(
        default=None, exclude_if=lambda value: value is None
    )
    review_command: Action | None = Field(default=None, exclude_if=lambda value: value is None)
    step_index: int | None = Field(default=None, ge=0, exclude_if=lambda value: value is None)
    pause: PauseReason | None = Field(default=None, exclude_if=lambda value: value is None)
    pause_data: dict[str, JsonValue] | None = Field(
        default=None,
        validation_alias=AliasChoices("pause_data", "merge"),
        exclude_if=lambda value: value is None,
    )

    def to_domain(self, scenario: Scenario) -> ScenarioState:
        """
        Восстанавливает позицию по имени команды, если в старом снимке её нет
        """
        index = self.step_index
        if index is None:
            for position, step in enumerate(scenario.steps):
                handler = step.on_error
                commands = (step, handler, handler.on_cancel if handler else None)
                if any(command and command.id == self.step for command in commands):
                    index = position
                    break
            else:
                raise ValueError(f"Не удалось восстановить позицию шага {self.step}")
        values = {name: getattr(self, name) for name in type(self).model_fields}
        return ScenarioState(**(values | {"step_index": index}))
