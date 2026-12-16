"""
Проверки API задач Битрикс24 через Gateway и Development
"""

import json
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest

from services.development.bitrix_client import BitrixClient
from services.development.development_run import WorkflowClient
from services.development.main import app as development_app
from services.development.run_service import DevelopmentRunService
from services.gateway.dependencies import GatewayDependencies
from services.gateway.main import app as gateway_app
from services.gateway.service_name import Service
from services.workflow.scenario_models import Scenario

pytestmark = pytest.mark.anyio


@pytest.fixture
async def bitrix_gateway(monkeypatch):
    """
    Соединяет оба приложения и подставляет транспорт REST API Битрикс24
    """
    requests = []

    def bitrix(request):
        """
        Возвращает карточки и имитирует отклонённый вебхук при чтении другой задачи
        """
        payload = json.loads(request.content)
        requests.append((request.url.path, payload))
        task = {"id": "12", "title": "Проверить отчёт", "responsibleId": "19", "status": "2"}
        if request.url.path.endswith("tasks.task.list"):
            return httpx.Response(200, json={"result": {"tasks": [task]}, "next": 50})
        if payload["taskId"] == 12:
            task["description"] = "Описание задачи"
            return httpx.Response(200, json={"result": {"task": task}})
        return httpx.Response(
            401, json={"error": "INVALID_CREDENTIALS", "error_description": "test-secret"}
        )

    async with (
        httpx.AsyncClient(transport=httpx.MockTransport(bitrix)) as bitrix_http,
        httpx.AsyncClient(transport=httpx.ASGITransport(app=development_app)) as development_http,
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=gateway_app), base_url="http://gateway"
        ) as gateway_http,
    ):
        monkeypatch.setattr(
            development_app.state,
            "bitrix_client",
            BitrixClient(bitrix_http, "https://portal.example/rest/19/test-secret/"),
            raising=False,
        )
        monkeypatch.setattr(
            gateway_app.state,
            "dependencies",
            GatewayDependencies(development_http, {Service.DEVELOPMENT: "http://development"}),
            raising=False,
        )
        yield gateway_http, requests


async def test_bitrix_task_list_and_details(bitrix_gateway):
    """
    Проверяет фильтр срока, пагинацию и маршрут чтения описания
    """
    client, requests = bitrix_gateway
    page = await client.get(
        "/bitrix/tasks", params={"deadline_from": "2026-12-09T10:00:00+03:00", "start": 0}
    )
    assert page.status_code == 200, page.text
    assert page.json()["next_start"] == 50
    assert page.json()["items"][0]["responsible_id"] == 19
    assert requests[0][1]["filter"] == {
        "RESPONSIBLE_ID": 19,
        ">=DEADLINE": "2026-12-09T10:00:00+03:00",
    }
    assert requests[0][1]["start"] == 0
    response = await client.get("/bitrix/tasks/12")
    assert response.status_code == 200
    assert response.json()["description"] == "Описание задачи"
    assert requests[1][1]["taskId"] == 12


async def test_bitrix_validation_and_provider_errors(bitrix_gateway):
    """
    Проверяет порядок сроков и отсутствие токена провайдера в ответе Gateway
    """
    client, requests = bitrix_gateway
    invalid = await client.get(
        "/bitrix/tasks",
        params={"deadline_from": "2026-12-10T00:00:00Z", "deadline_to": "2026-12-09T00:00:00Z"},
    )
    assert invalid.status_code == 422
    assert not requests
    denied = await client.get("/bitrix/tasks/13")
    assert denied.status_code == 502
    assert "test-secret" not in denied.text


async def test_start_development_uses_bitrix_context_and_project_branch(
    bitrix_gateway, monkeypatch
):
    """
    Проверяет регистрацию фиксированного сценария из API Development
    """
    client, _ = bitrix_gateway
    project_id, run_id = uuid4(), uuid4()
    submitted = []

    class Projects:
        """
        Возвращает зарегистрированный тестовый проект
        """

        async def get(self, identifier):
            """
            Сверяет UUID проекта и выдаёт его настроенную ветку
            """
            assert identifier == project_id
            return SimpleNamespace(default_branch="development")

    def register(request):
        """
        Проверяет совместимость определения с контрактом Workflow
        """
        assert request.url.path == f"/runs/{run_id}"
        submitted.append(Scenario.model_validate_json(request.content))
        return httpx.Response(202)

    async with httpx.AsyncClient(transport=httpx.MockTransport(register)) as upstream:
        monkeypatch.setattr(
            development_app.state,
            "development_run_service",
            DevelopmentRunService(
                Projects(),
                development_app.state.bitrix_client,
                WorkflowClient(upstream, "http://workflow"),
            ),
            raising=False,
        )
        response = await client.put(
            f"/development/runs/{run_id}",
            json={"project_id": str(project_id), "bitrix_task_id": 12, "confirmed": True},
        )
    assert response.status_code == 202
    scenario = submitted[0]
    assert scenario.approval_step == "review"
    assert scenario.steps[0].input["base_ref"] == "refs/heads/development"
    assert scenario.steps[0].input["description"] == "Описание задачи"


# Смещения страниц, на которых поддельный Битрикс24 отвечает превышением лимита запросов
RATE_LIMITED_STARTS: set[int] = set()


@pytest.fixture
async def board_gateway(monkeypatch):
    """
    Подставляет Битрикс24 с двумя страницами задач, проектами и комментариями
    """
    requests = []
    RATE_LIMITED_STARTS.clear()
    tasks = [
        {
            "id": "1",
            "title": "Отчёт",
            "priority": "2",
            "groupId": "7",
            "group": {"id": "7", "name": "Сайт"},
            "deadline": "",
        },
        {
            "id": "2",
            "title": "Логи",
            "priority": "1",
            "groupId": "0",
            "group": {"id": "0", "name": ""},
        },
        {
            "id": "3",
            "title": "Форма",
            "priority": "1",
            "groupId": "7",
            "group": {"id": "7", "name": "Сайт"},
            "deadline": "2026-12-20T18:00:00+03:00",
        },
    ]
    comments = [
        {
            "ID": "5",
            "AUTHOR_ID": "3",
            "AUTHOR_NAME": "Иван",
            "POST_DATE": "2026-12-10T10:00:00+03:00",
            "POST_MESSAGE": "Нужен [b]экспорт[/b]",
        },
        {
            "ID": "6",
            "AUTHOR_ID": "19",
            "AUTHOR_NAME": None,
            "POST_DATE": "",
            "POST_MESSAGE": "Принято",
        },
    ]

    def bitrix(request):
        """
        Отдаёт задачи по две на страницу, проекты владельца и комментарии задачи 12
        """
        payload = json.loads(request.content)
        method = request.url.path.rsplit("/", 1)[-1]
        requests.append((method, payload))
        if method == "tasks.task.list":
            start = payload["start"]
            if start in RATE_LIMITED_STARTS:
                return httpx.Response(503, json={"error": "QUERY_LIMIT_EXCEEDED"})
            page = {"result": {"tasks": tasks[start : start + 2]}}
            if start + 2 < len(tasks):
                page["next"] = start + 2
            return httpx.Response(200, json=page)
        if method == "task.commentitem.getlist":
            if payload["TASKID"] != 12:
                return httpx.Response(400, json={"error": "ERROR_TASK_NOT_FOUND"})
            return httpx.Response(200, json={"result": comments})
        if method == "sonet_group.user.groups":
            groups = [
                {"GROUP_ID": "9", "GROUP_NAME": "бэкенд", "ROLE": "K"},
                {"GROUP_ID": "7", "GROUP_NAME": "Сайт"},
                {"GROUP_ID": "11", "GROUP_NAME": "Заявка", "ROLE": "Z"},
            ]
            return httpx.Response(200, json={"result": groups})
        return httpx.Response(200, json={"result": {"task": {"id": "12", "title": "Отчёт"}}})

    async with (
        httpx.AsyncClient(transport=httpx.MockTransport(bitrix)) as bitrix_http,
        httpx.AsyncClient(transport=httpx.ASGITransport(app=development_app)) as development_http,
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=gateway_app), base_url="http://gateway"
        ) as gateway_http,
    ):
        monkeypatch.setattr(
            development_app.state,
            "bitrix_client",
            BitrixClient(bitrix_http, "https://portal.example/rest/19/test-secret/"),
            raising=False,
        )
        monkeypatch.setattr(
            gateway_app.state,
            "dependencies",
            GatewayDependencies(development_http, {Service.DEVELOPMENT: "http://development"}),
            raising=False,
        )
        yield gateway_http, requests


async def test_bitrix_board_returns_collected_pages_when_rate_limited(board_gateway):
    """
    Лимит запросов посреди сборки не роняет доску: собранное приходит с пометкой обрезки
    """
    client, _ = board_gateway
    RATE_LIMITED_STARTS.add(2)

    board = (await client.get("/bitrix/tasks/board")).json()

    assert [task["id"] for task in board["items"]] == [1, 2]
    assert board["truncated"] is True
    RATE_LIMITED_STARTS.add(0)
    assert (await client.get("/bitrix/tasks/board")).status_code == 503


async def test_bitrix_board_filters_sorting_and_groups(board_gateway):
    """
    Доска передаёт роль, статусы, проект и сортировку и собирает все страницы по проектам
    """
    client, requests = board_gateway
    response = await client.get(
        "/bitrix/tasks/board",
        params={"status": [2, 3], "role": "auditor", "sort_by": "priority", "direction": "desc"},
    )
    assert response.status_code == 200, response.text
    board = response.json()
    assert [task["id"] for task in board["items"]] == [1, 2, 3]
    assert board["truncated"] is False
    assert board["groups"] == [
        {"id": 7, "name": "Сайт", "count": 2},
        {"id": None, "name": "Без проекта", "count": 1},
    ]
    assert board["items"][0]["priority"] == 2 and board["items"][0]["deadline"] is None
    assert board["items"][1]["group"] is None and board["items"][1]["group_id"] is None
    method, payload = requests[0]
    assert method == "tasks.task.list"
    assert payload["filter"] == {"AUDITOR": 19, "STATUS": [2, 3]}
    assert payload["order"] == {"PRIORITY": "desc", "ID": "asc"}
    assert "GROUP_ID" in payload["select"] and "PRIORITY" in payload["select"]
    assert [request[1]["start"] for request in requests] == [0, 2]


async def test_bitrix_list_filters_project_and_rejects_bad_status(board_gateway):
    """
    Фильтр проекта уходит в Битрикс24, недопустимый статус отклоняется до запроса
    """
    client, requests = board_gateway
    assert (await client.get("/bitrix/tasks", params={"status": 9})).status_code == 422
    assert not requests
    page = await client.get("/bitrix/tasks", params={"group_id": 0, "sort_by": "deadline"})
    assert page.status_code == 200, page.text
    assert requests[0][1]["filter"] == {"RESPONSIBLE_ID": 19, "GROUP_ID": 0}
    assert requests[0][1]["order"] == {"DEADLINE": "asc", "ID": "asc"}


async def test_bitrix_comments_and_groups(board_gateway):
    """
    Комментарии читаются в порядке публикации, проекты — по алфавиту
    """
    client, _ = board_gateway
    comments = await client.get("/bitrix/tasks/12/comments")
    assert comments.status_code == 200, comments.text
    assert comments.json()["items"] == [
        {
            "id": 5,
            "author_id": 3,
            "author_name": "Иван",
            "created_at": "2026-12-10T10:00:00+03:00",
            "text": "Нужен [b]экспорт[/b]",
        },
        {"id": 6, "author_id": 19, "author_name": "", "created_at": None, "text": "Принято"},
    ]
    assert (await client.get("/bitrix/tasks/13/comments")).status_code == 404
    groups = await client.get("/bitrix/groups")
    assert groups.json() == {"items": [{"id": 9, "name": "бэкенд"}, {"id": 7, "name": "Сайт"}]}


async def test_start_development_passes_selected_comments(board_gateway, monkeypatch):
    """
    В запуск попадают только выбранные комментарии, отсутствующий номер отклоняется
    """
    client, _ = board_gateway
    project_id = uuid4()
    submitted = []

    class Projects:
        """
        Возвращает тестовый проект на ветке main
        """

        async def get(self, identifier):
            """
            Выдаёт проект с основной веткой
            """
            return SimpleNamespace(default_branch="main")

    def register(request):
        """
        Запоминает зарегистрированный сценарий
        """
        submitted.append(Scenario.model_validate_json(request.content))
        return httpx.Response(202)

    async with httpx.AsyncClient(transport=httpx.MockTransport(register)) as upstream:
        monkeypatch.setattr(
            development_app.state,
            "development_run_service",
            DevelopmentRunService(
                Projects(),
                development_app.state.bitrix_client,
                WorkflowClient(upstream, "http://workflow"),
            ),
            raising=False,
        )
        body = {"project_id": str(project_id), "bitrix_task_id": 12, "confirmed": True}
        accepted = await client.put(
            f"/development/runs/{uuid4()}",
            json=body | {"comment_ids": [5], "include_description": False},
        )
        missing = await client.put(
            f"/development/runs/{uuid4()}", json=body | {"comment_ids": [5, 99]}
        )
    assert accepted.status_code == 202, accepted.text
    step_input = submitted[0].steps[0].input
    assert step_input["description"] == ""
    assert step_input["comments"] == [
        {
            "author": "Иван",
            "created_at": "2026-12-10T10:00:00+03:00",
            "text": "Нужен [b]экспорт[/b]",
        }
    ]
    assert missing.status_code == 422
    assert "99" in missing.json()["detail"]
    assert len(submitted) == 1


def test_long_comments_are_clipped_to_worker_limits():
    """
    Длинный комментарий обрезается с пометкой, чтобы запуск не упал на шаге реализации
    """
    from services.common.constant.development import COMMENT_AUTHOR_MAX, COMMENT_TEXT_MAX
    from services.development.development_run import _task_comment
    from services.development.schema.bitrix import BitrixComment

    comment = BitrixComment.model_validate(
        {"ID": "1", "AUTHOR_NAME": "А" * 300, "POST_MESSAGE": "x" * (COMMENT_TEXT_MAX + 50)}
    )
    clipped = _task_comment(comment)

    assert len(clipped["text"]) == COMMENT_TEXT_MAX
    assert clipped["text"].endswith("[комментарий обрезан]")
    assert len(clipped["author"]) == COMMENT_AUTHOR_MAX
    short = BitrixComment.model_validate({"ID": "2", "AUTHOR_NAME": "Иван", "POST_MESSAGE": "ok"})
    assert _task_comment(short)["text"] == "ok"
