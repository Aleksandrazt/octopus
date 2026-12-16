"""
Шаблон сценария разработки и его регистрация в Workflow
"""

from enum import StrEnum
from http import HTTPStatus
from typing import Final, Literal, NotRequired, Protocol, TypedDict
from uuid import UUID

import httpx

from services.common.constant.development import (
    COMMENT_AUTHOR_MAX,
    COMMENT_TEXT_MAX,
    TRUNCATED_MARK,
    clip,
)
from services.common.errors import IntegrationError, transport_errors
from services.common.queue_contract import ClaudeTask
from services.development.schema.bitrix import BitrixComment, BitrixTask
from services.development.schema.run import StartDevelopmentRun

DEVELOPMENT_CATEGORY: Final = "development"
BRANCH_REF_PREFIX: Final = "refs/heads/"


class StepId(StrEnum):
    """
    Имена шагов сценария разработки
    """

    IMPLEMENTATION = "implementation"
    REVIEW = "review"
    DRAFTS = "drafts"


class TaskComment(TypedDict):
    """
    Комментарий задачи, переданный исполнителю по выбору пользователя
    """

    author: str
    created_at: str | None
    text: str


class DevelopmentInput(TypedDict):
    """
    Аргументы шага реализации задачи
    """

    run_id: str
    project_id: str
    bitrix_task_id: int
    base_ref: str
    title: str
    description: str
    instructions: str
    confirmed: bool
    comments: NotRequired[list[TaskComment]]


class ImplementationStep(TypedDict):
    """
    Шаг реализации с явно заданными аргументами
    """

    id: Literal[StepId.IMPLEMENTATION]
    type: Literal[ClaudeTask.DEVELOP]
    input: DevelopmentInput


class ChainedStep(TypedDict):
    """
    Шаг, получающий аргументы из результата предыдущего шага
    """

    id: StepId
    type: ClaudeTask
    input_from: StepId


class DevelopmentScenario(TypedDict):
    """
    Определение сценария разработки в формате Workflow
    """

    category: str
    approval_step: StepId
    steps: list[ImplementationStep | ChainedStep]


class ProjectBranch(Protocol):
    """
    Часть проекта, нужная для выбора базовой ветки
    """

    default_branch: str


class RunRegistrationError(IntegrationError):
    """
    Ошибка регистрации сценария разработки
    """


def _task_comment(comment: BitrixComment) -> TaskComment:
    """
    Переводит комментарий Битрикс24 во вход исполнителя в пределах его ограничений

    Длинный комментарий (лог, вставленный код) обрезается с пометкой, иначе запуск
    зарегистрировался бы и упал уже на шаге реализации.
    """
    created_at = comment.created_at.isoformat() if comment.created_at else None
    return {
        "author": clip(comment.author_name, COMMENT_AUTHOR_MAX),
        "created_at": created_at,
        "text": clip(comment.text, COMMENT_TEXT_MAX, TRUNCATED_MARK),
    }


def development_scenario(
    run_id: UUID,
    body: StartDevelopmentRun,
    project: ProjectBranch,
    source_task: BitrixTask,
    comments: list[BitrixComment] | None = None,
) -> DevelopmentScenario:
    """
    Формирует фиксированный сценарий с ручной проверкой перед черновиками
    """
    step_input: DevelopmentInput = {
        "run_id": str(run_id),
        "project_id": str(body.project_id),
        "bitrix_task_id": source_task.id,
        "base_ref": f"{BRANCH_REF_PREFIX}{project.default_branch}",
        "title": source_task.title,
        "description": (source_task.description or "") if body.include_description else "",
        "instructions": body.instructions,
        "confirmed": body.confirmed,
    }
    if comments:
        step_input["comments"] = [_task_comment(comment) for comment in comments]
    implementation: ImplementationStep = {
        "id": StepId.IMPLEMENTATION,
        "type": ClaudeTask.DEVELOP,
        "input": step_input,
    }
    return {
        "category": DEVELOPMENT_CATEGORY,
        "approval_step": StepId.REVIEW,
        "steps": [
            implementation,
            {"id": StepId.REVIEW, "type": ClaudeTask.REVIEW, "input_from": StepId.IMPLEMENTATION},
            {
                "id": StepId.DRAFTS,
                "type": ClaudeTask.DEVELOPMENT_DRAFTS,
                "input_from": StepId.REVIEW,
            },
        ],
    }


class WorkflowClient:
    """
    HTTP-адаптер отправки сценариев из Development в Workflow
    """

    def __init__(self, http: httpx.AsyncClient, base_url: str) -> None:
        """
        Сохраняет транспорт и адрес Workflow
        """
        self.http = http
        self.base_url = base_url.rstrip("/")

    async def submit(self, run_id: UUID, definition: DevelopmentScenario) -> None:
        """
        Регистрирует сценарий с переданным идентификатором
        """
        with transport_errors(
            unavailable="Workflow недоступен", timeout="Истекло время ожидания Workflow"
        ):
            response = await self.http.put(f"{self.base_url}/runs/{run_id}", json=definition)
        if response.status_code == HTTPStatus.CONFLICT:
            raise RunRegistrationError(HTTPStatus.CONFLICT, "UUID запуска уже занят")
        if response.status_code != HTTPStatus.ACCEPTED:
            raise RunRegistrationError(
                HTTPStatus.BAD_GATEWAY, "Workflow не принял запуск разработки"
            )
