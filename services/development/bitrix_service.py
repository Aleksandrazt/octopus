"""
Сценарии просмотра задач и проектов Битрикс24
"""

import asyncio
import logging
from collections.abc import Awaitable, Callable
from dataclasses import dataclass

from services.common.errors import IntegrationError
from services.development.bitrix_models import (
    BitrixComment,
    BitrixGroup,
    BitrixTask,
    FileContent,
    PlanStage,
    TaskPage,
)
from services.development.board_policy import (
    BOARD_LIMIT,
    PLAN_STAGE_LIMIT,
    GroupSummary,
    group_summary,
    member_groups,
)
from services.development.contracts import BitrixTasks
from services.development.schema.bitrix import TaskQuery

logger = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class TaskBoard:
    """
    Задачи выборки до лимита, сводка по проектам и признак обрезки
    """

    items: list[BitrixTask]
    groups: list[GroupSummary]
    truncated: bool


@dataclass(frozen=True, slots=True)
class PlanColumn:
    """
    Колонка личного плана с её задачами
    """

    stage: PlanStage
    items: list[BitrixTask]


@dataclass(frozen=True, slots=True)
class TaskPlan:
    """
    Личный план владельца вебхука по колонкам и признак обрезки
    """

    owner_id: int
    columns: list[PlanColumn]
    truncated: bool


class BitrixService:
    """
    Задачи, доска и проекты Битрикс24 владельца вебхука
    """

    def __init__(self, tasks: BitrixTasks) -> None:
        """
        Сохранить адаптер чтения задач Битрикс24
        """
        self._tasks = tasks

    async def page(self, query: TaskQuery) -> TaskPage:
        """
        Страница задач с фильтрами и сортировкой
        """
        return await self._tasks.fetch_page(query)

    async def board(self, query: TaskQuery) -> TaskBoard:
        """
        Собрать всю выборку постранично до лимита и разложить задачи по проектам
        """
        items, truncated = await _collect(
            lambda start: self._tasks.fetch_page(query.model_copy(update={"start": start})),
            BOARD_LIMIT,
            query.start,
        )
        return TaskBoard(items=items, groups=group_summary(items), truncated=truncated)

    async def plan(self) -> TaskPlan:
        """
        Собрать личный план: колонки по порядку Битрикс24 и незавершённые задачи каждой
        """
        stages = sorted(await self._tasks.plan_stages(), key=lambda stage: (stage.sort, stage.id))
        collected = await asyncio.gather(*(self._plan_items(stage.id) for stage in stages))
        return TaskPlan(
            owner_id=await self._tasks.owner_id(),
            columns=[
                PlanColumn(stage, items)
                for stage, (items, _) in zip(stages, collected, strict=True)
            ],
            truncated=any(truncated for _, truncated in collected),
        )

    async def _plan_items(self, stage_id: int) -> tuple[list[BitrixTask], bool]:
        """
        Задачи одной колонки плана до лимита
        """
        return await _collect(
            lambda start: self._tasks.plan_page(stage_id, start), PLAN_STAGE_LIMIT
        )

    async def task(self, task_id: int) -> BitrixTask:
        """
        Карточка задачи
        """
        return await self._tasks.get(task_id)

    async def comments(self, task_id: int) -> list[BitrixComment]:
        """
        Комментарии задачи в порядке публикации
        """
        return await self._tasks.comments(task_id)

    async def file(self, file_id: int) -> FileContent:
        """
        Содержимое файла, приложенного к комментарию
        """
        return await self._tasks.file(file_id)

    async def groups(self) -> list[BitrixGroup]:
        """
        Проекты, где владелец вебхука состоит, без заявок и приглашений
        """
        return member_groups(await self._tasks.groups())


async def _collect(
    fetch: Callable[[int], Awaitable[TaskPage]], limit: int, start: int = 0
) -> tuple[list[BitrixTask], bool]:
    """
    Собрать страницы задач до лимита и сообщить, обрезана ли выборка
    """
    items: list[BitrixTask] = []
    next_start: int | None = start
    while next_start is not None and len(items) < limit:
        try:
            page = await fetch(next_start)
        except IntegrationError:
            # Без первой страницы показывать нечего; дальше отдаём собранное
            # с пометкой об обрезке, например при лимите запросов Битрикс24
            if not items:
                raise
            logger.warning("Сборка задач Битрикс24 прервана на смещении %s", next_start)
            break
        items.extend(page.items)
        next_start = page.next_start
    return items[:limit], next_start is not None or len(items) > limit
