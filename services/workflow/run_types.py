"""
Типы состояния запуска и причины переходов
"""

from dataclasses import dataclass
from enum import StrEnum
from typing import Annotated, Final, Literal, Self, TypeVar

from pydantic import Field, JsonValue

from services.common.constant.enums import TaskStatus
from services.common.schemas.task import TaskState

STEP_FAILED_MESSAGE: Final = "Ошибка выполнения шага"
UNAVAILABLE_STEP: Final = "unavailable"

_Value = TypeVar("_Value")


def _is_none(value: object) -> bool:
    """
    Распознаёт незаполненное необязательное поле
    """
    return value is None


# Пустое поле не попадает в JSONB и HTTP-ответ: так сохраняется формат ранних снимков
OmittedIfNone = Annotated[_Value | None, Field(exclude_if=_is_none)]


class Decision(StrEnum):
    """
    Решение пользователя в точке ожидания
    """

    RESOLVED = "resolved"
    APPROVE = "approve"
    CANCEL = "cancel"


ReviewDecision = Literal[Decision.APPROVE, Decision.CANCEL]


class RunStatus(StrEnum):
    """
    Состояние сценария с учётом восстановления, паузы и отмены
    """

    RUNNING = "running"
    WAITING_FOR_INPUT = "waiting_for_input"
    SUCCEEDED = "succeeded"
    RECOVERED = "recovered"
    FAILED = "failed"
    CANCELLED = "cancelled"


class PauseReason(StrEnum):
    """
    Причина паузы, определяющая проверку при подтверждении
    """

    MANUAL_ACTION = "manual_action"
    MERGE_CONFLICT = "merge_conflict"
    # Ожидание решения по шагу ручной проверки; имя сохранено ради прежних снимков
    DEVELOPMENT_REVIEW = "development_review"


@dataclass(frozen=True, slots=True)
class StepFailure:
    """
    Понятная пользователю ошибка и данные для проверки при продолжении
    """

    message: str
    pause: PauseReason = PauseReason.MANUAL_ACTION
    data: dict[str, JsonValue] | None = None

    @classmethod
    def from_outcome(cls, outcome: TaskState) -> Self | None:
        """
        Возвращает ошибку по умолчанию для неуспешного исхода без прикладной классификации
        """
        if outcome.status != TaskStatus.FAILED:
            return None
        return cls(outcome.error or STEP_FAILED_MESSAGE)
