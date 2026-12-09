"""
Переходы и состояние запуска сценария
"""

from dataclasses import dataclass, field
from uuid import UUID, uuid4

from pydantic import JsonValue

from services.common.constant.enums import TaskStatus
from services.common.schemas.task import Task, TaskState
from services.workflow.run_types import (
    Decision,
    PauseReason,
    ReviewDecision,
    RunStatus,
    StepFailure,
)
from services.workflow.scenario_models import Action, LiteralStep, ResultStep, Scenario, StepOutcome


@dataclass
class ScenarioState:
    """
    Доменное состояние запуска без привязки к типам обработчиков
    """

    run_id: UUID
    step: str
    task_id: UUID | None
    status: RunStatus = RunStatus.RUNNING
    completed: dict[str, StepOutcome] = field(default_factory=dict)
    error: str | None = None
    decision: Decision | None = None
    step_index: int = 0
    pause: PauseReason | None = None
    pause_data: dict[str, JsonValue] | None = None
    review_decision: ReviewDecision | None = None
    review_command: Action | None = None

    def current_command(self, scenario: Scenario) -> LiteralStep | ResultStep | Action:
        """
        Возвращает назначенную команду основного шага, диагностики или отмены
        """
        if self.review_command is not None:
            return self.review_command
        step = scenario.steps[self.step_index]
        handler = step.on_error
        if self.decision == Decision.CANCEL:
            if handler is None or handler.on_cancel is None:
                raise ValueError("В сценарии отсутствует команда отмены")
            return handler.on_cancel
        if handler is not None and self.step == handler.id:
            return handler
        return step

    def arguments(self, command: LiteralStep | ResultStep | Action) -> JsonValue:
        """
        Возвращает явные аргументы или результат указанного предшественника
        """
        if isinstance(command, ResultStep):
            return self.completed[command.input_from].result
        return command.input

    def schedule(self, scenario: Scenario) -> Task | None:
        """
        Назначает основной шаг по сохранённой позиции
        """
        return self.schedule_step(scenario.steps[self.step_index])

    def schedule_step(self, command: LiteralStep | ResultStep | Action) -> Task | None:
        """
        Формирует задачу из команды и её аргументов
        """
        self.step = command.id
        arguments = self.arguments(command)
        if not isinstance(arguments, dict):
            self.status = RunStatus.FAILED
            self.task_id = None
            self.error = f"Для шага {command.id} нужен результат в виде JSON-объекта"
            return None
        task = Task(id=uuid4(), type=command.type, input=arguments)
        self.task_id = task.id
        return task

    def finish_step(self, scenario: Scenario) -> Task | None:
        """
        Назначает следующий основной шаг или завершает сценарий
        """
        if self.step_index + 1 == len(scenario.steps):
            self.status = RunStatus.SUCCEEDED
            return None
        self.step_index += 1
        self.status = RunStatus.RUNNING
        return self.schedule(scenario)

    def schedule_repeat(self, command: Action, task_id: UUID) -> Task:
        """
        Назначает дополнительную команду для текущего основного шага
        """
        self.step = command.id
        self.task_id = task_id
        self.status = RunStatus.RUNNING
        self.pause = None
        self.review_command = command
        return Task(id=task_id, type=command.type, input=command.input)

    def pause_review(
        self, scenario: Scenario, outcome: TaskState, failure: StepFailure | None
    ) -> None:
        """
        Сохраняет исход проверки и возвращает запуск к ручному решению
        """
        self.step = scenario.steps[self.step_index].id
        self.review_command = None
        self.error = failure.message if failure else None
        if failure is None:
            self.completed[self.step] = StepOutcome(task_id=outcome.id, result=outcome.result)
        self.pause = PauseReason.DEVELOPMENT_REVIEW
        self.status = RunStatus.WAITING_FOR_INPUT

    def advance(
        self, scenario: Scenario, outcome: TaskState, failure: StepFailure | None = None
    ) -> Task | None:
        """
        Применяет прикладной исход и выбирает следующий переход
        """
        handler = scenario.steps[self.step_index].on_error
        handling_error = handler is not None and self.step == handler.id
        cancelling = self.decision == Decision.CANCEL
        if failure is None and outcome.status == TaskStatus.FAILED:
            failure = StepFailure(outcome.error or "Ошибка выполнения шага")
        if self.review_command or (self.step == scenario.approval_step and failure is None):
            self.pause_review(scenario, outcome, failure)
            return None
        if failure is not None:
            if handling_error or cancelling:
                self.error = f"{self.error}. Ошибка шага {self.step}: {failure.message}"
            else:
                self.error = failure.message
                if handler is not None:
                    self.pause = failure.pause
                    self.pause_data = failure.data
                    return self.schedule_step(handler)
            self.status = RunStatus.FAILED
            return None

        self.completed[self.step] = StepOutcome(task_id=outcome.id, result=outcome.result)
        if cancelling:
            self.status = RunStatus.CANCELLED
        elif handling_error:
            self.status = RunStatus.WAITING_FOR_INPUT if handler.on_cancel else RunStatus.RECOVERED
        else:
            return self.finish_step(scenario)
        return None
