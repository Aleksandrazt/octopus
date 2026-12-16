"""
Представление и контракты истории разработки
"""

from dataclasses import dataclass, field
from datetime import datetime
from typing import Final, Protocol
from uuid import UUID

from services.workflow.run_types import RunStatus
from services.workflow.scenario_models import LiteralStep, Scenario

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
    title: str = ""


@dataclass(frozen=True, slots=True)
class RunSubject:
    """
    Проект, задача Битрикс24 и заголовок запуска разработки
    """

    project_id: UUID
    bitrix_task_id: int
    title: str = ""


def run_subject(scenario: Scenario) -> RunSubject | None:
    """
    Проект, задача и заголовок из входа первого шага; у других запусков их нет
    """
    initial = scenario.steps[0]
    if scenario.category != DEVELOPMENT_CATEGORY or not isinstance(initial, LiteralStep):
        return None
    try:
        return RunSubject(
            UUID(str(initial.input["project_id"])),
            int(str(initial.input["bitrix_task_id"])),
            str(initial.input.get("title") or ""),
        )
    except (KeyError, TypeError, ValueError):
        return None


@dataclass(frozen=True, slots=True)
class HistoryFilter:
    """
    Отбор журнала разработки по проекту, задаче и состояниям; пустые поля не фильтруют
    """

    project_id: UUID | None = None
    bitrix_task_id: int | None = None
    statuses: frozenset[RunStatus] = field(default_factory=frozenset)


NO_FILTER: Final = HistoryFilter()


class DevelopmentHistory(Protocol):
    """
    Чтение журнала разработки
    """

    async def history(
        self, limit: int, offset: int, filters: HistoryFilter = NO_FILTER
    ) -> list[DevelopmentRunRecord]:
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
