"""
Интерпретация исходов Git для Workflow и проверка конфликта слияния
"""

from dataclasses import dataclass
from uuid import uuid4

from pydantic import JsonValue, ValidationError

from services.common.constant.enums import TaskStatus
from services.common.schemas.task import Task, TaskState
from services.workflow.errors import VerificationRejected, VerificationUnavailable
from services.workflow.git_evidence import MergeEvidence
from services.workflow.run_types import PauseReason, StepFailure
from services.workflow.scenario import ScenarioState
from services.workflow.verification import QueuedVerification


class GitWriteOutcome:
    """
    Интерпретирует конфликт записи и требует доказательства для неуспешного merge
    """

    def classify(self, arguments: dict[str, JsonValue], outcome: TaskState) -> StepFailure | None:
        """
        Сохраняет тип причины даже при недоступных метаданных Git
        """
        result = outcome.result
        conflict = isinstance(result, dict) and result.get("outcome") == "conflict"
        if not conflict and outcome.status != TaskStatus.FAILED:
            return None
        message = outcome.error or (
            "Конфликт слияния Git"
            if arguments.get("action") == "merge"
            else "Операция Git не завершилась успешно"
        )
        if arguments.get("action") != "merge":
            return StepFailure(message)
        data = result.get("merge") if isinstance(result, dict) else None
        return StepFailure(
            message, PauseReason.MERGE_CONFLICT, data if isinstance(data, dict) else None
        )


@dataclass(frozen=True)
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
        task = Task(id=uuid4(), type="git_verify_merge", input=evidence.model_dump(mode="json"))
        result = await self.verification.execute(task)
        if isinstance(result, dict) and result.get("verified") is False:
            raise VerificationRejected("Git не подтвердил завершение слияния")
        if not isinstance(result, dict) or result.get("verified") is not True:
            raise VerificationUnavailable("Worker вернул некорректный результат проверки")
