"""
Сценарии просмотра задач и проектов Битрикс24
"""

import logging
from dataclasses import dataclass

from services.common.errors import IntegrationError
from services.development.bitrix_models import (
    BitrixComment,
    BitrixGroup,
    BitrixTask,
    FileContent,
    TaskPage,
)
from services.development.board_policy import (
    BOARD_LIMIT,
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
        items: list[BitrixTask] = []
        start: int | None = query.start
        while start is not None and len(items) < BOARD_LIMIT:
            try:
                page = await self._tasks.fetch_page(query.model_copy(update={"start": start}))
            except IntegrationError:
                # Без первой страницы показывать нечего; дальше отдаём собранное
                # с пометкой об обрезке, например при лимите запросов Битрикс24
                if not items:
                    raise
                logger.warning("Сборка доски задач Битрикс24 прервана на смещении %s", start)
                break
            items.extend(page.items)
            start = page.next_start
        truncated = start is not None or len(items) > BOARD_LIMIT
        items = items[:BOARD_LIMIT]
        return TaskBoard(items=items, groups=group_summary(items), truncated=truncated)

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
