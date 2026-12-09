"""
Проверки сценария запуска разработки
"""

import json
from http import HTTPStatus
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import httpx
import pytest

from services.common.errors import IntegrationError
from services.common.queue_contract import ClaudeTask
from services.development.development_run import WorkflowClient
from services.development.run_service import DevelopmentRunService, ProjectNotFoundError
from services.development.schema.bitrix import BitrixTask
from services.development.schema.run import StartDevelopmentRun

pytestmark = pytest.mark.anyio


@pytest.fixture
def command():
    """
    Возвращает подтверждённую команду запуска разработки
    """
    return StartDevelopmentRun(
        project_id=uuid4(), bitrix_task_id=12, instructions="Без миграций", confirmed=True
    )


@pytest.fixture
def tasks():
    """
    Возвращает источник с карточкой задачи без описания
    """
    return SimpleNamespace(get=AsyncMock(return_value=BitrixTask(id=12, title="Отчёт")))


def projects_with(branch):
    """
    Возвращает хранилище проектов с одним проектом на заданной ветке
    """
    project = None if branch is None else SimpleNamespace(default_branch=branch)
    return SimpleNamespace(get=AsyncMock(return_value=project))


async def test_start_submits_previous_json_format(command, tasks):
    """
    Сценарий собирается из проекта и задачи и уходит в Workflow в прежнем формате
    """
    run_id = uuid4()
    sent = []

    def workflow(request):
        """
        Запоминает тело регистрации и принимает запуск
        """
        sent.append((request.url.path, json.loads(request.content)))
        return httpx.Response(HTTPStatus.ACCEPTED)

    async with httpx.AsyncClient(transport=httpx.MockTransport(workflow)) as http:
        service = DevelopmentRunService(
            projects_with("release"), tasks, WorkflowClient(http, "http://workflow/")
        )
        await service.start(run_id, command)

    tasks.get.assert_awaited_once_with(12)
    assert sent == [
        (
            f"/runs/{run_id}",
            {
                "category": "development",
                "approval_step": "review",
                "steps": [
                    {
                        "id": "implementation",
                        "type": ClaudeTask.DEVELOP.value,
                        "input": {
                            "run_id": str(run_id),
                            "project_id": str(command.project_id),
                            "bitrix_task_id": 12,
                            "base_ref": "refs/heads/release",
                            "title": "Отчёт",
                            "description": "",
                            "instructions": "Без миграций",
                            "confirmed": True,
                        },
                    },
                    {
                        "id": "review",
                        "type": ClaudeTask.REVIEW.value,
                        "input_from": "implementation",
                    },
                    {
                        "id": "drafts",
                        "type": ClaudeTask.DEVELOPMENT_DRAFTS.value,
                        "input_from": "review",
                    },
                ],
            },
        )
    ]


async def test_start_rejects_unknown_project(command, tasks):
    """
    Без проекта задача не читается и сценарий не регистрируется
    """
    runs = SimpleNamespace(submit=AsyncMock())
    service = DevelopmentRunService(projects_with(None), tasks, runs)
    with pytest.raises(ProjectNotFoundError):
        await service.start(uuid4(), command)
    tasks.get.assert_not_awaited()
    runs.submit.assert_not_awaited()


@pytest.mark.parametrize(
    ("outcome", "status", "message"),
    [
        (httpx.Response(HTTPStatus.CONFLICT), HTTPStatus.CONFLICT, "UUID запуска уже занят"),
        (httpx.Response(HTTPStatus.OK), HTTPStatus.BAD_GATEWAY, "Workflow не принял"),
        (
            httpx.ConnectError("http://workflow/secret"),
            HTTPStatus.SERVICE_UNAVAILABLE,
            "недоступен",
        ),
        (httpx.ReadTimeout("http://workflow/secret"), HTTPStatus.GATEWAY_TIMEOUT, "ожидания"),
    ],
)
async def test_start_reports_workflow_errors(command, tasks, outcome, status, message):
    """
    Отказ и сбой транспорта Workflow превращаются в ошибку интеграции без адреса
    """

    def workflow(request):
        """
        Возвращает заданный ответ или сбой Workflow
        """
        if isinstance(outcome, Exception):
            raise outcome
        return outcome

    async with httpx.AsyncClient(transport=httpx.MockTransport(workflow)) as http:
        service = DevelopmentRunService(
            projects_with("main"), tasks, WorkflowClient(http, "http://workflow")
        )
        with pytest.raises(IntegrationError, match=message) as error:
            await service.start(uuid4(), command)
    assert error.value.status == status
    assert "secret" not in str(error.value)
    assert error.value.__cause__ is None


@pytest.mark.parametrize(
    ("failure", "status", "detail"),
    [
        (ProjectNotFoundError(), HTTPStatus.NOT_FOUND, "Проект не найден"),
        (
            IntegrationError(HTTPStatus.GATEWAY_TIMEOUT, "Истекло время ожидания Workflow"),
            HTTPStatus.GATEWAY_TIMEOUT,
            "Истекло время ожидания Workflow",
        ),
    ],
)
async def test_start_endpoint_translates_errors(command, failure, status, detail):
    """
    Обработчик переводит отсутствие проекта и ошибку интеграции в HTTP-ответ
    """
    from services.development.main import app, get_development_run_service

    runs = SimpleNamespace(start=AsyncMock(side_effect=failure))
    app.dependency_overrides[get_development_run_service] = lambda: runs
    try:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as client:
            response = await client.put(
                f"/development/runs/{uuid4()}", json=command.model_dump(mode="json")
            )
    finally:
        app.dependency_overrides.clear()
    assert response.status_code == status
    assert response.json() == {"detail": detail}
