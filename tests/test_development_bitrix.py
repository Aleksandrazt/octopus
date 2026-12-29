"""
Проверки API задач Битрикс24 через Gateway и Development
"""

import json

import httpx
import pytest

from services.common.secrets import ChainedSecrets, CredentialsSecrets, EnvSecrets
from services.development.bitrix_client import BitrixClient
from services.development.bitrix_service import BitrixService
from services.development.config import DevelopmentConfig
from services.development.main import app as development_app
from services.development.main import webhook_source
from services.gateway.dependencies import GatewayDependencies
from services.gateway.main import app as gateway_app
from services.gateway.service_name import Service

WEBHOOK = "https://portal.example/rest/19/test-secret/"


class StaticWebhook:
    """
    Источник секретов с заданным адресом вебхука
    """

    def __init__(self, url: str) -> None:
        self.url = url

    async def get(self, key: str) -> str | None:
        """
        Вернуть вебхук по его машинному ключу
        """
        return self.url if key == "bitrix.webhook_url" else None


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
            "bitrix_service",
            BitrixService(BitrixClient(bitrix_http, StaticWebhook(WEBHOOK))),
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


# Успешные ответы Битрикс24 без карточки: так он отвечает на чужую или несуществующую задачу
MISSING_TASK_RESULTS: dict[int, object] = {15: [], 16: {"task": False}}

# Смещения страниц, на которых поддельный Битрикс24 отвечает превышением лимита запросов
RATE_LIMITED_STARTS: set[int] = set()
# Колонки личного плана, на которых он отвечает так же
RATE_LIMITED_STAGES: set[int] = set()
# Битрикс24 отдаёт колонки словарём, порядок задаёт SORT
PLAN_STAGES = {
    "435": {"ID": "435", "TITLE": "Сделаю на неделе", "SORT": "200", "SYSTEM_TYPE": None},
    "433": {"ID": "433", "TITLE": "Не спланированы", "SORT": "100", "SYSTEM_TYPE": "NEW"},
}
PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 100_000


def _broken_download() -> httpx.Response:
    """
    Обрыв связи, в тексте которого есть адрес с токеном
    """
    raise httpx.ConnectError(f"{WEBHOOK}download/")


# Ответы на скачивание по id файла; заявленный тип намеренно неверный
CHAT_FILES = {
    "7": lambda: httpx.Response(200, content=PNG, headers={"content-type": "text/html"}),
    "8": lambda: httpx.Response(200, content=b"<script>", headers={"content-type": "text/html"}),
    "9": lambda: httpx.Response(403, text="test-secret"),
    "10": _broken_download,
    "11": lambda: httpx.Response(302, headers={"location": f"{WEBHOOK}download/?token=7"}),
}

# Поддельный вебхук без права im
CHAT_SCOPE_MISSING_FLAG: list[bool] = []


@pytest.fixture
async def board_gateway(monkeypatch):
    """
    Подставляет Битрикс24 с двумя страницами задач, проектами и комментариями
    """
    requests = []
    RATE_LIMITED_STARTS.clear()
    RATE_LIMITED_STAGES.clear()
    CHAT_SCOPE_MISSING_FLAG.clear()
    tasks = [
        {
            "id": "1",
            "title": "Отчёт",
            "priority": "2",
            "groupId": "7",
            "group": {"id": "7", "name": "Сайт"},
            "deadline": "",
            "tags": {"41": {"id": 41, "title": "P1"}, "42": {"id": 42, "title": "отчёты"}},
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

    chat = {
        "messages": [
            {
                "id": 92,
                "author_id": 3,
                "date": "2026-12-11T09:00:00+03:00",
                "text": "Смотри макет",
                "params": {"FILE_ID": [7, 8, "tmp9"]},
            },
            {"id": 91, "author_id": 0, "date": "2026-12-10T12:00:00+03:00", "text": "Срок изменён"},
            {"id": 90, "author_id": 19, "date": "2026-12-10T11:00:00+03:00", "text": "Беру"},
            # Сообщение в неизвестном формате пропускается, остальные показываются
            {"id": "x", "author_id": 3, "text": "битое"},
        ],
        "users": [{"id": 3, "name": "Иван"}, {"id": 19, "name": "Саша"}],
        # Битрикс24 отдаёт файлы чата списком
        "files": [
            {"id": 7, "name": "макет.png", "type": "image"},
            {"id": 8, "name": "смета.xlsx", "type": "file"},
            # Вложение в неизвестном формате пропускается, текст комментария остаётся
            {"id": "tmp9", "name": "битое.png", "type": "image"},
        ],
    }

    def bitrix(request):
        """
        Отдаёт задачи по две на страницу, проекты владельца, комментарии задачи 12 и чат задачи 14
        """
        if request.method == "GET":
            return CHAT_FILES[request.url.params["token"]]()
        payload = json.loads(request.content)
        method = request.url.path.rsplit("/", 1)[-1]
        requests.append((method, payload))
        if method == "im.v2.File.download":
            if CHAT_SCOPE_MISSING_FLAG:
                return httpx.Response(401, json={"error": "insufficient_scope"})
            token = str(payload["fileId"])
            if token not in CHAT_FILES:
                return httpx.Response(400, json={"error": "FILE_NOT_FOUND"})
            url = f"{WEBHOOK}download/?token={token}"
            return httpx.Response(200, json={"result": {"downloadUrl": url}})
        if method == "task.stages.get":
            return httpx.Response(200, json={"result": PLAN_STAGES})
        if method == "tasks.task.list" and "STAGES_ID" in payload["filter"]:
            if payload["filter"]["STAGES_ID"] in RATE_LIMITED_STAGES:
                return httpx.Response(503, json={"error": "QUERY_LIMIT_EXCEEDED"})
            planned = tasks[2:] if payload["filter"]["STAGES_ID"] == 435 else tasks[:2]
            return httpx.Response(200, json={"result": {"tasks": planned}})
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
        if method == "im.dialog.messages.get":
            if CHAT_SCOPE_MISSING_FLAG:
                return httpx.Response(401, json={"error": "insufficient_scope"})
            return httpx.Response(200, json={"result": chat})
        if method == "tasks.task.get" and payload["taskId"] == 13:
            return httpx.Response(400, json={"error": "ERROR_TASK_NOT_FOUND"})
        if method == "tasks.task.get" and payload["taskId"] in MISSING_TASK_RESULTS:
            return httpx.Response(200, json={"result": MISSING_TASK_RESULTS[payload["taskId"]]})
        if method == "tasks.task.get" and payload["taskId"] == 14:
            task = {"id": "14", "title": "Чат", "chatId": "500"}
            return httpx.Response(200, json={"result": {"task": task}})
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
            "bitrix_service",
            BitrixService(BitrixClient(bitrix_http, StaticWebhook(WEBHOOK))),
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
    assert board["items"][0]["tags"] == ["P1", "отчёты"] and board["items"][1]["tags"] == []
    assert "chat_id" not in board["items"][0]
    assert board["items"][1]["group"] is None and board["items"][1]["group_id"] is None
    method, payload = requests[0]
    assert method == "tasks.task.list"
    assert payload["filter"] == {"AUDITOR": 19, "REAL_STATUS": [2, 3]}
    assert payload["order"] == {"PRIORITY": "desc", "ID": "asc"}
    assert {"GROUP_ID", "PRIORITY", "TAGS"} <= set(payload["select"])
    assert [request[1]["start"] for request in requests] == [0, 2]


async def test_bitrix_plan_lists_stages_with_open_tasks(board_gateway):
    """
    План собирает колонки по порядку и читает незавершённые задачи, где владелец участвует
    """
    client, requests = board_gateway

    response = await client.get("/bitrix/plan")

    assert response.status_code == 200, response.text
    plan = response.json()
    assert plan["owner_id"] == 19 and plan["truncated"] is False
    assert [
        (stage["title"], stage["unplanned"], [task["id"] for task in stage["items"]])
        for stage in plan["stages"]
    ] == [("Не спланированы", True, [1, 2]), ("Сделаю на неделе", False, [3])]
    assert requests[0] == ("task.stages.get", {"entityId": 0})
    assert {request[1]["filter"]["STAGES_ID"] for request in requests[1:]} == {433, 435}
    assert requests[1][1]["filter"] == {"STAGES_ID": 433, "MEMBER": 19, "!STATUS": 5}


async def test_bitrix_plan_reports_failed_stage(board_gateway):
    """
    Сбой колонки виден ошибкой: неполный план не выдаётся за полный
    """
    client, _ = board_gateway
    RATE_LIMITED_STAGES.add(435)

    assert (await client.get("/bitrix/plan")).status_code == 503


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
            "files": [],
        },
        {
            "id": 6,
            "author_id": 19,
            "author_name": "",
            "created_at": None,
            "text": "Принято",
            "files": [],
        },
    ]
    assert (await client.get("/bitrix/tasks/13/comments")).status_code == 404
    groups = await client.get("/bitrix/groups")
    assert groups.json() == {"items": [{"id": 9, "name": "бэкенд"}, {"id": 7, "name": "Сайт"}]}


@pytest.mark.parametrize("task_id", sorted(MISSING_TASK_RESULTS))
async def test_bitrix_missing_task_answers_not_found(board_gateway, task_id):
    """
    Ответ без карточки задачи даёт 404 для карточки и комментариев, а не 502
    """
    client, _ = board_gateway
    for path in (f"/bitrix/tasks/{task_id}", f"/bitrix/tasks/{task_id}/comments"):
        response = await client.get(path)
        assert response.status_code == 404, response.text
        assert response.json()["detail"] == "Задача Битрикс24 не найдена"


async def test_bitrix_board_hides_tasks_without_deadline(board_gateway):
    """
    Флаг has_deadline уходит в Битрикс24 фильтром непустого срока
    """
    client, requests = board_gateway
    response = await client.get("/bitrix/tasks/board", params={"has_deadline": "true"})
    assert response.status_code == 200, response.text
    assert requests[0][1]["filter"] == {"RESPONSIBLE_ID": 19, "!DEADLINE": ""}


async def test_bitrix_comments_come_from_task_chat(board_gateway):
    """
    Комментарии задачи нового формата читаются из её чата без системных сообщений
    """
    client, requests = board_gateway
    comments = await client.get("/bitrix/tasks/14/comments")
    assert comments.status_code == 200, comments.text
    assert comments.json()["items"] == [
        {
            "id": 90,
            "author_id": 19,
            "author_name": "Саша",
            "created_at": "2026-12-10T11:00:00+03:00",
            "text": "Беру",
            "files": [],
        },
        {
            "id": 92,
            "author_id": 3,
            "author_name": "Иван",
            "created_at": "2026-12-11T09:00:00+03:00",
            "text": "Смотри макет",
            "files": [
                {"id": 7, "name": "макет.png", "is_image": True},
                {"id": 8, "name": "смета.xlsx", "is_image": False},
            ],
        },
    ]
    chat_call = next(payload for method, payload in requests if method == "im.dialog.messages.get")
    assert chat_call == {"DIALOG_ID": "chat500", "LIMIT": 50}
    assert not any(method == "task.commentitem.getlist" for method, _ in requests)


@pytest.mark.parametrize(
    ("file_id", "body", "media_type", "disposition"),
    [
        (7, PNG, "image/png", "inline"),
        # Облачный Битрикс24 переадресует на файловое хранилище
        (11, PNG, "image/png", "inline"),
        (8, b"<script>", "application/octet-stream", "attachment"),
    ],
)
async def test_bitrix_file_content(board_gateway, file_id, body, media_type, disposition):
    """
    Картинка открывается в браузере, остальное скачивается, заявленному типу доверия нет
    """
    client, requests = board_gateway
    response = await client.get(f"/bitrix/files/{file_id}/content")
    assert response.status_code == 200, response.text
    assert response.content == body
    assert response.headers["content-type"] == media_type
    assert response.headers["content-disposition"] == disposition
    assert response.headers["x-content-type-options"] == "nosniff"
    assert requests == [("im.v2.File.download", {"fileId": file_id})]


@pytest.mark.parametrize(("file_id", "status"), [(404, 404), (9, 502), (10, 503), (0, 422)])
async def test_bitrix_file_errors_hide_token(board_gateway, file_id, status):
    """
    Сбой скачивания даёт понятный статус и не раскрывает ссылку с токеном вебхука
    """
    client, _ = board_gateway
    response = await client.get(f"/bitrix/files/{file_id}/content")
    assert response.status_code == status
    assert "test-secret" not in response.text


async def test_bitrix_file_explains_missing_scope(board_gateway):
    """
    Без права im файл отвечает тем же кодом настройки, что и комментарии
    """
    client, _ = board_gateway
    CHAT_SCOPE_MISSING_FLAG.append(True)
    response = await client.get("/bitrix/files/7/content")
    assert response.status_code == 503
    assert response.json()["code"] == "bitrix_scope_missing"


async def test_bitrix_chat_comments_explain_missing_scope(board_gateway):
    """
    Без права im вебхук получает понятную ошибку с кодом настройки, а не пустой список
    """
    client, _ = board_gateway
    CHAT_SCOPE_MISSING_FLAG.append(True)
    response = await client.get("/bitrix/tasks/14/comments")
    assert response.status_code == 503
    body = response.json()
    assert body["code"] == "bitrix_scope_missing"
    assert "im" in body["detail"]


@pytest.mark.parametrize("webhook", ["", "https://portal.example/not-a-webhook/"])
async def test_unconfigured_webhook_reports_code(monkeypatch, webhook):
    """
    Без вебхука ответ несёт код причины: интерфейс по нему подсказывает, что настроить
    """
    async with (
        httpx.AsyncClient() as bitrix_http,
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=development_app), base_url="http://development"
        ) as client,
    ):
        monkeypatch.setattr(
            development_app.state,
            "bitrix_service",
            BitrixService(BitrixClient(bitrix_http, StaticWebhook(webhook))),
            raising=False,
        )
        response = await client.get("/bitrix/groups")
    assert response.status_code == 503
    assert response.json() == {
        "detail": "Не настроен входящий вебхук Битрикс24",
        "code": "bitrix_not_configured",
    }


async def test_webhook_comes_from_credentials_before_env(monkeypatch):
    """
    Вебхук берётся из записи bitrix.webhook_url, без неё — из BITRIX_WEBHOOK_URL
    """
    monkeypatch.setenv("BITRIX_WEBHOOK_URL", "https://env.example/rest/7/env-token/")
    asked: list[httpx.Request] = []

    def credentials(request: httpx.Request) -> httpx.Response:
        asked.append(request)
        if len(asked) == 1:
            return httpx.Response(200, json={"value": WEBHOOK, "fields": {}})
        return httpx.Response(404, json={"detail": "нет записи"})

    async with httpx.AsyncClient(transport=httpx.MockTransport(credentials)) as http:
        source = ChainedSecrets(
            [
                CredentialsSecrets(http, "http://credentials", "development-token"),
                EnvSecrets({"bitrix.webhook_url": "BITRIX_WEBHOOK_URL"}),
            ]
        )
        client = BitrixClient(http, source)
        assert str(await client.webhook()) == WEBHOOK
        assert str(await client.webhook()) == "https://env.example/rest/7/env-token/"
    assert asked[0].url.path == "/internal/secrets/bitrix.webhook_url"
    assert asked[0].headers["Authorization"] == "Bearer development-token"


async def test_empty_credentials_url_reads_webhook_from_env(monkeypatch):
    """
    Пустой CREDENTIALS_URL выключает связь с Credentials: вебхук берётся из окружения
    """
    monkeypatch.setenv("CREDENTIALS_URL", "")
    monkeypatch.setenv("BITRIX_WEBHOOK_URL", WEBHOOK)
    config = DevelopmentConfig.from_env()
    assert config.credentials_url == ""

    def credentials(request: httpx.Request) -> httpx.Response:
        raise AssertionError("Credentials не должен вызываться")

    async with httpx.AsyncClient(transport=httpx.MockTransport(credentials)) as http:
        source = webhook_source(http, config)
        assert isinstance(source, EnvSecrets)
        assert str(await BitrixClient(http, source).webhook()) == WEBHOOK


async def test_down_credentials_reads_webhook_from_env(monkeypatch):
    """
    Недоступный Credentials не ломает Битрикс24: вебхук берётся из окружения
    """
    monkeypatch.setenv("CREDENTIALS_URL", "http://credentials:8000")
    monkeypatch.setenv("CREDENTIALS_TOKEN", "development-token")
    monkeypatch.setenv("BITRIX_WEBHOOK_URL", WEBHOOK)
    config = DevelopmentConfig.from_env()

    def credentials(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("connection refused", request=request)

    async with httpx.AsyncClient(transport=httpx.MockTransport(credentials)) as http:
        source = webhook_source(http, config)
        assert str(await BitrixClient(http, source).webhook()) == WEBHOOK


async def test_missing_token_file_reads_webhook_from_env(monkeypatch, tmp_path):
    """
    Без файла токена Credentials сервис стартует и читает вебхук только из окружения
    """
    monkeypatch.setenv("CREDENTIALS_URL", "http://credentials:8000")
    monkeypatch.setenv("CREDENTIALS_TOKEN", "")
    monkeypatch.setenv("CREDENTIALS_TOKEN_FILE", str(tmp_path / "missing"))
    config = DevelopmentConfig.from_env()
    assert config.credentials_token == ""
    async with httpx.AsyncClient() as http:
        assert isinstance(webhook_source(http, config), EnvSecrets)
