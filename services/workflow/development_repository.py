"""
Запросы истории разработки и журнала повторной проверки
"""

import logging
from uuid import UUID

from sqlalchemy import Row, func, select

from services.workflow.development_contract import (
    DEVELOPMENT_CATEGORY,
    REVIEW_FEEDBACK_FIELD,
    DevelopmentRunRecord,
    review_step_name,
)
from services.workflow.models import ScenarioRun, TaskRecord
from services.workflow.run_types import UNAVAILABLE_STEP, RunStatus
from services.workflow.session_repository import SessionRepository

logger = logging.getLogger(__name__)


class DevelopmentRepository(SessionRepository):
    """
    Выполняет запросы Development в открытой транзакции Workflow
    """

    async def history(self, limit: int, offset: int) -> list[DevelopmentRunRecord]:
        """
        Выбирает последние зарегистрированные запуски разработки
        """
        initial = ScenarioRun.definition["steps"][0]["input"]
        rows = await self.db.execute(
            select(
                ScenarioRun.id.label("run_id"),
                ScenarioRun.created_at,
                ScenarioRun.progress["status"].astext.label("status"),
                ScenarioRun.progress["step"].astext.label("step"),
                initial["project_id"].astext.label("project_id"),
                initial["bitrix_task_id"].astext.label("bitrix_task_id"),
            )
            .where(ScenarioRun.definition["category"].astext == DEVELOPMENT_CATEGORY)
            .order_by(ScenarioRun.created_at.desc(), ScenarioRun.id.desc())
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
    )
