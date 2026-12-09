"""
Интерпретация исходов Git для Workflow и проверка конфликта слияния
"""

from dataclasses import dataclass
from enum import StrEnum
from typing import Final
from uuid import uuid4

from pydantic import JsonValue, ValidationError

from services.common.constant.enums import TaskStatus
from services.common.queue_contract import WorkerTask
from services.common.schemas.task import Task, TaskState
from services.workflow.errors import VerificationRejected, VerificationUnavailable
from services.workflow.git_evidence import MergeEvidence
from services.workflow.run_types import PauseReason, StepFailure
from services.workflow.scenario import ScenarioState
from services.workflow.verification import QueuedVerification

MERGE_CONFLICT_MESSAGE: Final = "Конфликт слияния Git"
GIT_WRITE_FAILED_MESSAGE: Final = "Операция Git не завершилась успешно"
VERIFIED_FIELD: Final = "verified"
MERGE_ACTION: Final = "merge"
CONFLICT_OUTCOME: Final = "conflict"


class GitWriteField(StrEnum):
    """
    Поля аргументов и результата команды записи Git
    """

    ACTION = "action"
    OUTCOME = "outcome"
    MERGE = "merge"


class GitWriteOutcome:
    """
    Интерпретирует конфликт записи и требует доказательства для неуспешного merge
    """

    def classify(self, arguments: dict[str, JsonValue], outcome: TaskState) -> StepFailure | None:
        """
        Сохраняет тип причины даже при недоступных метаданных Git
        """
        result = outcome.result
        conflict = (
            isinstance(result, dict) and result.get(GitWriteField.OUTCOME) == CONFLICT_OUTCOME
        )
        if not conflict and outcome.status != TaskStatus.FAILED:
            return None
        if arguments.get(GitWriteField.ACTION) != MERGE_ACTION:
            return StepFailure(outcome.error or GIT_WRITE_FAILED_MESSAGE)
        data = result.get(GitWriteField.MERGE) if isinstance(result, dict) else None
        return StepFailure(
            outcome.error or MERGE_CONFLICT_MESSAGE,
            PauseReason.MERGE_CONFLICT,
            data if isinstance(data, dict) else None,
        )


@dataclass(frozen=True, slots=True)
class GitMergeVerifier:
    """
    Проверяет исходное слияние через задание чтения в общей очереди
    """

    verification: QueuedVerification

    async def verify(self, state: ScenarioState) -> None:
        """
        Различает незавершённое слияние и ошибку получения результата
        """
        try:
            evidence = MergeEvidence.model_validate(state.pause_data)
        except ValidationError as exc:
            raise VerificationUnavailable("Не удалось сохранить данные исходного слияния") from exc
        task = Task(
            id=uuid4(), type=WorkerTask.GIT_VERIFY_MERGE, input=evidence.model_dump(mode="json")
        )
        result = await self.verification.execute(task)
        if isinstance(result, dict) and result.get(VERIFIED_FIELD) is False:
            raise VerificationRejected("Git не подтвердил завершение слияния")
        if not isinstance(result, dict) or result.get(VERIFIED_FIELD) is not True:
            raise VerificationUnavailable("Worker вернул некорректный результат проверки")
