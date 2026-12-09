"""
Представление и контракты истории разработки
"""

from dataclasses import dataclass
from datetime import datetime
from typing import Final, Protocol
from uuid import UUID

from services.workflow.run_types import RunStatus

DEVELOPMENT_CATEGORY: Final = "development"
REVIEW_STEP: Final = "review"
DRAFT_STEP: Final = "drafts"
REVIEW_FEEDBACK_FIELD: Final = "review_feedback"


def review_step_name(task_id: UUID) -> str:
    """
    Возвращает имя повторной команды проверки в журнале Workflow
    """
    return f"review-{task_id}"


@dataclass(frozen=True, slots=True)
class DevelopmentRunRecord:
    """
    Запись истории запуска разработки
    """

    run_id: UUID
    created_at: datetime
    status: RunStatus
    step: str
    project_id: UUID
    bitrix_task_id: int


class DevelopmentHistory(Protocol):
    """
    Чтение журнала разработки
    """

    async def history(self, limit: int, offset: int) -> list[DevelopmentRunRecord]:
        """
        Возвращает страницу истории запусков
        """
        ...


class ReviewRequests(Protocol):
    """
    Проверка идемпотентности запросов повторного ревью
    """

    async def matches_review(self, run_id: UUID, task_id: UUID, feedback: str) -> bool | None:
        """
        Сравнивает запрос с сохранённой командой при её наличии
        """
        ...
