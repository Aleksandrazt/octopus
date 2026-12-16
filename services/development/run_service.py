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
from services.development.schema.bitrix import BitrixComment, BitrixCommentList, BitrixTask
from services.development.schema.run import StartDevelopmentRun


class ProjectNotFoundError(LookupError):
    """
    Проект для запуска разработки не зарегистрирован
    """


class CommentsNotFoundError(LookupError):
    """
    Выбранные для передачи комментарии не найдены в задаче
    """

    def __init__(self, missing: list[int]) -> None:
        """
        Запоминает номера отсутствующих комментариев
        """
        super().__init__(missing)
        self.missing = missing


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

    async def comments(self, task_id: int) -> BitrixCommentList:
        """
        Читает комментарии задачи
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
        comments = await self._selected_comments(command)
        await self._runs.submit(
            run_id, development_scenario(run_id, command, project, source, comments)
        )

    async def _selected_comments(self, command: StartDevelopmentRun) -> list[BitrixComment]:
        """
        Возвращает выбранные пользователем комментарии в порядке публикации
        """
        if not command.comment_ids:
            return []
        selected = set(command.comment_ids)
        comments = (await self._tasks.comments(command.bitrix_task_id)).items
        found = [comment for comment in comments if comment.id in selected]
        missing = sorted(selected - {comment.id for comment in found})
        if missing:
            raise CommentsNotFoundError(missing)
        return found
