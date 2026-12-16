"""
Запросы истории разработки и журнала повторной проверки
"""

import logging
from uuid import UUID

from sqlalchemy import Row, func, select

from services.workflow.development_contract import (
    NO_FILTER,
    REVIEW_FEEDBACK_FIELD,
    DevelopmentRunRecord,
    HistoryFilter,
    review_step_name,
)
from services.workflow.models import (
    DEVELOPMENT_RUN,
    RUN_BITRIX_TASK_ID,
    RUN_PROJECT_ID,
    ScenarioRun,
    TaskRecord,
)
from services.workflow.run_types import UNAVAILABLE_STEP, RunStatus
from services.workflow.session_repository import SessionRepository

logger = logging.getLogger(__name__)


class DevelopmentRepository(SessionRepository):
    """
    Выполняет запросы Development в открытой транзакции Workflow
    """

    async def history(
        self, limit: int, offset: int, filters: HistoryFilter = NO_FILTER
    ) -> list[DevelopmentRunRecord]:
        """
        Выбирает последние зарегистрированные запуски разработки с учётом отбора
        """
        initial = ScenarioRun.definition["steps"][0]["input"]
        status = ScenarioRun.progress["status"].astext
        statement = select(
            ScenarioRun.id.label("run_id"),
            ScenarioRun.created_at,
            status.label("status"),
            ScenarioRun.progress["step"].astext.label("step"),
            RUN_PROJECT_ID.label("project_id"),
            RUN_BITRIX_TASK_ID.label("bitrix_task_id"),
            initial["title"].astext.label("title"),
        ).where(DEVELOPMENT_RUN)
        if filters.project_id is not None:
            statement = statement.where(RUN_PROJECT_ID == str(filters.project_id))
        if filters.bitrix_task_id is not None:
            statement = statement.where(RUN_BITRIX_TASK_ID == str(filters.bitrix_task_id))
        if filters.statuses:
            statement = statement.where(status.in_(sorted(filters.statuses)))
        rows = await self.db.execute(
            statement.order_by(ScenarioRun.created_at.desc(), ScenarioRun.id.desc())
            .offset(offset)
            .limit(limit)
        )
        records = []
        for row in rows:
            try:
                records.append(_history_record(row))
            except (ValueError, TypeError, AttributeError):
                logger.warning(
                    "Запуск разработки %s пропущен в истории из-за повреждения снимка", row.run_id
                )
        return records

    async def matches_review(self, run_id: UUID, task_id: UUID, feedback: str) -> bool | None:
        """
        Сверяет повторный запрос проверки с сохранённой командой
        """
        return await self.db.scalar(
            select(
                func.coalesce(
                    (TaskRecord.run_id == run_id)
                    & (TaskRecord.step_name == review_step_name(task_id))
                    & (TaskRecord.payload["input"][REVIEW_FEEDBACK_FIELD].astext == feedback),
                    False,
                )
            ).where(TaskRecord.id == task_id)
        )


def _history_record(row: Row) -> DevelopmentRunRecord:
    """
    Преобразует строку выборки в запись истории с проверкой сохранённых значений
    """
    return DevelopmentRunRecord(
        row.run_id,
        row.created_at,
        RunStatus(row.status),
        row.step or UNAVAILABLE_STEP,
        UUID(row.project_id),
        int(row.bitrix_task_id),
        row.title or "",
    )
