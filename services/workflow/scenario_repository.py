"""
Операции с запусками сценариев в текущей транзакции
"""

from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from services.common.constant.enums import TaskStatus
from services.workflow.models import ScenarioRun, TaskRecord
from services.workflow.scenario import Scenario, ScenarioState, StepOutcome


class StoredProgress(BaseModel):
    """
    Стабильное представление прогресса в JSONB
    """

    model_config = ConfigDict(from_attributes=True)
    run_id: UUID
    status: TaskStatus = TaskStatus.RUNNING
    step: str
    task_id: UUID | None
    completed: dict[str, StepOutcome] = Field(default_factory=dict)
    error: str | None = None

    def to_domain(self) -> ScenarioState:
        """
        Восстанавливает доменное состояние из сохранённых полей
        """
        return ScenarioState(
            run_id=self.run_id,
            status=self.status,
            step=self.step,
            task_id=self.task_id,
            completed=self.completed,
            error=self.error,
        )


class ScenarioRepository:
    """
    Читает и сохраняет согласованные снимки запусков
    """

    def __init__(self, session: AsyncSession):
        """
        Принимает открытую сессию
        """
        self.db = session

    async def insert(self, scenario: Scenario, state: ScenarioState) -> bool:
        """
        Регистрирует первый снимок и сообщает о создании строки
        """
        stmt = insert(ScenarioRun).values(
            id=state.run_id,
            definition=scenario.model_dump(mode="json"),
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
                select(ScenarioRun.definition == scenario.model_dump(mode="json")).where(
                    ScenarioRun.id == run_id
                )
            )
            is True
        )

    async def get(self, run_id: UUID) -> ScenarioState | None:
        """
        Читает прогресс по идентификатору запуска
        """
        row = await self.db.get(ScenarioRun, run_id)
        return StoredProgress.model_validate(row.progress).to_domain() if row else None

    async def claim_pending(self) -> list[tuple[Scenario, ScenarioState, bool]]:
        """
        Выбирает снимки и отмечает время их проверки
        """
        rows = await self.db.execute(
            select(ScenarioRun, TaskRecord.published)
            .join(
                TaskRecord,
                (TaskRecord.run_id == ScenarioRun.id)
                & (TaskRecord.step_name == ScenarioRun.progress["step"].astext),
            )
            .where(ScenarioRun.active)
            .order_by(ScenarioRun.checked_at, ScenarioRun.id)
            .limit(32)
            .with_for_update(of=ScenarioRun, skip_locked=True)
        )
        snapshots = []
        for row, published in rows:
            row.checked_at = func.now()
            snapshots.append(
                (
                    Scenario.model_validate(row.definition),
                    StoredProgress.model_validate(row.progress).to_domain(),
                    published,
                )
            )
        return snapshots

    async def replace(self, expected_task: UUID, state: ScenarioState) -> bool:
        """
        Записывает переход только для актуального назначения
        """
        stmt = (
            update(ScenarioRun)
            .where(
                ScenarioRun.id == state.run_id,
                ScenarioRun.active,
                ScenarioRun.progress["task_id"].astext == str(expected_task),
            )
            .values(
                progress=StoredProgress.model_validate(state).model_dump(mode="json"),
                active=state.status == TaskStatus.RUNNING,
            )
        )
        return await self.db.scalar(stmt.returning(ScenarioRun.id)) is not None
