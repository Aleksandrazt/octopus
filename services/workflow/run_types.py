"""
Типы состояния запуска и причины переходов
"""

from dataclasses import dataclass
from enum import StrEnum
from typing import Literal

from pydantic import JsonValue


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
    DEVELOPMENT_REVIEW = "development_review"


@dataclass(frozen=True)
class StepFailure:
    """
    Понятная пользователю ошибка и данные для проверки при продолжении
    """

    message: str
    pause: PauseReason = PauseReason.MANUAL_ACTION
    data: dict[str, JsonValue] | None = None
