"""
Сценарий запуска разработки по задаче Битрикс24
"""

from typing import Protocol
from uuid import UUID

from services.development.development_run import (
    DevelopmentScenario,
    ProjectBranch,
    development_scenario,
)
from services.development.schema.bitrix import BitrixTask
from services.development.schema.run import StartDevelopmentRun


class ProjectNotFoundError(LookupError):
    """
    Проект для запуска разработки не зарегистрирован
    """


class ProjectLookup(Protocol):
    """
    Чтение проекта, для которого запускается разработка
    """

    async def get(self, project_id: UUID) -> ProjectBranch | None:
        """
        Возвращает проект или None, если его нет
        """
        ...


class TaskSource(Protocol):
    """
    Источник карточки задачи, по которой ведётся разработка
    """

    async def get(self, task_id: int) -> BitrixTask:
        """
        Читает карточку задачи
        """
        ...


class RunRegistry(Protocol):
    """
    Регистрация сценария в исполнителе
    """

    async def submit(self, run_id: UUID, definition: DevelopmentScenario) -> None:
        """
        Регистрирует сценарий под переданным идентификатором
        """
        ...


class DevelopmentRunService:
    """
    Собирает контекст проекта и задачи и регистрирует сценарий разработки
    """

    def __init__(self, projects: ProjectLookup, tasks: TaskSource, runs: RunRegistry) -> None:
        """
        Сохраняет источники контекста и реестр запусков
        """
        self._projects = projects
        self._tasks = tasks
        self._runs = runs

    async def start(self, run_id: UUID, command: StartDevelopmentRun) -> None:
        """
        Запускает преднастроенный сценарий для проекта и задачи из команды

        Ошибки интеграций передаются вызывающему без изменений.
        """
        project = await self._projects.get(command.project_id)
        if project is None:
            raise ProjectNotFoundError(command.project_id)
        source = await self._tasks.get(command.bitrix_task_id)
        await self._runs.submit(run_id, development_scenario(run_id, command, project, source))
