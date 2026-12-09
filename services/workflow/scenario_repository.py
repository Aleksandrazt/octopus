"""
Операции с запусками сценариев в текущей транзакции
"""

import logging
from typing import Final
from uuid import UUID

from pydantic import ValidationError
from sqlalchemy import func, select, update
from sqlalchemy.dialects.postgresql import insert

from services.workflow.models import ScenarioRun, TaskRecord
from services.workflow.progress import StoredProgress
from services.workflow.run_types import UNAVAILABLE_STEP, RunStatus
from services.workflow.scenario import ScenarioState
from services.workflow.scenario_models import Scenario
from services.workflow.session_repository import SessionRepository

logger = logging.getLogger(__name__)
CLAIM_BATCH_SIZE: Final = 32
CORRUPT_RUN_ERROR: Final = "Повреждено сохранённое состояние запуска"


class ScenarioRepository(SessionRepository):
    """
    Читает и сохраняет согласованные снимки запусков
    """

    async def insert(self, scenario: Scenario, state: ScenarioState) -> bool:
        """
        Регистрирует первый снимок и сообщает о создании строки
        """
        stmt = insert(ScenarioRun).values(
            id=state.run_id,
            definition=scenario.model_dump(mode="json", exclude_none=True),
            progress=StoredProgress.model_validate(state).model_dump(mode="json"),
            active=True,
        )
        return (
            await self.db.scalar(stmt.on_conflict_do_nothing().returning(ScenarioRun.id))
            is not None
        )

    async def matches(self, run_id: UUID, scenario: Scenario) -> bool:
        """
        Сравнивает сохранённое определение по правилам JSONB
        """
        return (
            await self.db.scalar(
                select(
                    ScenarioRun.definition == scenario.model_dump(mode="json", exclude_none=True)
                ).where(ScenarioRun.id == run_id)
            )
            is True
        )

    async def get(self, run_id: UUID) -> ScenarioState | None:
        """
        Читает прогресс по идентификатору запуска
        """
        row = await self.db.get(ScenarioRun, run_id)
        if row is None:
            return None
        if _quarantined(row):
            return ScenarioState(
                run_id, UNAVAILABLE_STEP, None, RunStatus.FAILED, error=CORRUPT_RUN_ERROR
            )
        return _decode_run(row)[1]

    async def snapshot(self, run_id: UUID) -> tuple[Scenario, ScenarioState] | None:
        """
        Читает определение и снимок без блокировки запуска
        """
        row = await self.db.get(ScenarioRun, run_id)
        if row is None or _quarantined(row):
            return None
        return _decode_run(row)

    async def claim_pending(self) -> list[tuple[Scenario, ScenarioState, bool]]:
        """
        Выбирает снимки и отмечает время их проверки
        """
        rows = await self.db.execute(
            select(ScenarioRun, TaskRecord.id, TaskRecord.published)
            .outerjoin(
                TaskRecord,
                (TaskRecord.run_id == ScenarioRun.id)
                & (TaskRecord.step_name == ScenarioRun.progress["step"].astext),
            )
            .where(ScenarioRun.active)
            .order_by(ScenarioRun.checked_at, ScenarioRun.id)
            .limit(CLAIM_BATCH_SIZE)
            .with_for_update(of=ScenarioRun, skip_locked=True)
        )
        snapshots = []
        for row, task_id, published in rows:
            row.checked_at = func.now()
            try:
                scenario, state = _decode_run(row)
                state.ensure_assigned(scenario, task_id)
            except (ValidationError, ValueError, LookupError):
                _quarantine(row)
                continue
            snapshots.append((scenario, state, published))
        return snapshots

    async def replace(
        self,
        expected_task: UUID,
        state: ScenarioState,
        *,
        expected_status: RunStatus = RunStatus.RUNNING,
    ) -> bool:
        """
        Записывает переход только для актуального назначения
        """
        stmt = (
            update(ScenarioRun)
            .where(
                ScenarioRun.id == state.run_id,
                ScenarioRun.progress["status"].astext == expected_status.value,
                ScenarioRun.progress["task_id"].astext == str(expected_task),
            )
            .values(
                progress=StoredProgress.model_validate(state).model_dump(mode="json"),
                active=state.status == RunStatus.RUNNING,
            )
        )
        return await self.db.scalar(stmt.returning(ScenarioRun.id)) is not None


def _quarantine(row: ScenarioRun) -> None:
    """
    Исключает запуск с повреждённым снимком из обработки и сохраняет причину
    """
    logger.warning("Запуск %s исключён из обработки из-за повреждения снимка", row.id)
    row.active = False
    row.progress = (row.progress if isinstance(row.progress, dict) else {}) | {
        "status": RunStatus.FAILED.value,
        "error": CORRUPT_RUN_ERROR,
    }


def _quarantined(row: ScenarioRun) -> bool:
    """
    Распознаёт запуск, исключённый из обработки из-за повреждённого снимка
    """
    return (
        not row.active
        and isinstance(row.progress, dict)
        and row.progress.get("error") == CORRUPT_RUN_ERROR
    )


def _decode_run(row: ScenarioRun) -> tuple[Scenario, ScenarioState]:
    """
    Восстанавливает согласованные определение и снимок запуска
    """
    scenario = Scenario.model_validate(row.definition)
    state = StoredProgress.model_validate(row.progress).to_domain(scenario)
    if state.run_id != row.id or state.step_index >= len(scenario.steps):
        raise ValueError("Некорректный идентификатор или позиция запуска")
    return scenario, state
