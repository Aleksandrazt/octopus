"""
Проверки маршрутов и агрегации состояния Gateway
"""

import httpx
import pytest

from services.gateway.dependencies import GatewayDependencies, get_dependencies
from services.gateway.main import app
from services.gateway.service_name import Service

pytestmark = pytest.mark.anyio


@pytest.fixture
async def gateway_client(monkeypatch):
    """
    Запустить Gateway с тестовыми адресами
    """
    for service in Service:
        monkeypatch.setenv(f"{service.name}_URL", f"http://{service.value}.test")

    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://gateway"
        ) as client,
    ):
        dependencies = app.state.dependencies
        assert not dependencies.client.is_closed
        assert dependencies.urls[Service.DEVELOPMENT] == "http://development.test"
        try:
            yield client
        finally:
            app.dependency_overrides.clear()
    assert dependencies.client.is_closed


async def test_gateway_health(gateway_client):
    """
    Gateway возвращает успешный ответ со своим именем
    """
    response = await gateway_client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "service": "gateway"}


@pytest.mark.parametrize(
    ("method", "path", "status"),
    [
        ("POST", "/health", 405),
        ("POST", "/check_all_services", 405),
        ("GET", "/missing-route", 404),
        ("GET", "/development/runs", 404),
        ("PUT", "/development/runs/00000000-0000-0000-0000-000000000001", 404),
    ],
)
async def test_gateway_routing(gateway_client, method, path, status):
    """
    Gateway отклоняет запросы вне объявленного контракта
    """
    response = await gateway_client.request(method, path)
    assert response.status_code == status
    if status == 405:
        assert "GET" in response.headers["allow"]


@pytest.mark.parametrize(
    ("failure", "error"),
    [
        (None, None),
        (httpx.ConnectError("Test connection failure"), "development недоступен"),
        (httpx.ReadTimeout("Test timeout"), "development недоступен"),
        (httpx.Response(500), "development вернул ошибку"),
        (httpx.Response(200, content=b"not json"), "Некорректный ответ от development"),
        (httpx.Response(200, json={"status": "ok"}), "Некорректный ответ от development"),
        (
            httpx.Response(200, json={"status": "broken", "service": "development"}),
            "Некорректный ответ от development",
        ),
        (
            httpx.Response(200, json={"status": "ok", "service": "diary"}),
            "Некорректный ответ от development",
        ),
    ],
)
async def test_gateway_dependency_responses(gateway_client, failure, error):
    """
    Сбой одной зависимости сохраняет результаты остальных сервисов
    """
    visited = set()

    def handle_request(request: httpx.Request) -> httpx.Response:
        """
        Вернуть заданный результат для Development и здоровый ответ для остальных
        """
        assert request.method == "GET"
        assert request.url.path == "/health"
        service = request.url.host.removesuffix(".test")
        visited.add(service)
        if service == Service.DEVELOPMENT:
            if isinstance(failure, Exception):
                raise failure
            if failure is not None:
                return failure
        return httpx.Response(200, json={"status": "ok", "service": service})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handle_request)) as upstream:
        dependencies = GatewayDependencies(upstream, app.state.dependencies.urls)
        if failure is None:
            app.state.dependencies = dependencies
        else:
            app.dependency_overrides[get_dependencies] = lambda: dependencies
        response = await gateway_client.get("/check_all_services")
    assert response.status_code == 200
    expected = {service.value: {"status": "ok"} for service in Service}
    expected["gateway"] = {"status": "ok"}
    if error is not None:
        expected["development"] = {"status": "error", "error": error}
    assert response.json() == expected
    assert visited == {service.value for service in Service}


@pytest.mark.parametrize(
    ("method", "path", "body", "status"),
    [
        ("POST", "/projects", {"name": "Project"}, 201),
        ("GET", "/projects", None, 200),
        ("GET", "/projects/00000000-0000-0000-0000-000000000001", None, 404),
        ("PATCH", "/projects/00000000-0000-0000-0000-000000000001", {"name": None}, 422),
        ("POST", "/projects/bulk-delete", ["00000000-0000-0000-0000-000000000001"], 200),
        ("GET", "/task-marks", None, 200),
        ("PUT", "/task-marks/1412", {"queue": "now"}, 200),
        ("DELETE", "/task-marks/1412", None, 200),
        ("GET", "/task-days", None, 200),
        ("PUT", "/task-days/1412", {"day": "2026-12-16"}, 200),
        ("DELETE", "/task-days/1412", None, 200),
    ],
)
async def test_gateway_forwards_project_routes(gateway_client, method, path, body, status):
    """
    Передать путь, параметры и тело в Development и сохранить его ответ
    """
    from json import loads

    params = (
        [("sort_by", "created_at"), ("cursor", "value==")]
        if path == "/projects" and method == "GET"
        else []
    )

    def handle_request(request: httpx.Request) -> httpx.Response:
        """
        Проверить запрос, отправленный в Development
        """
        assert request.method == method
        assert request.url.host == "development.test"
        assert request.url.path == path
        assert request.url.params.multi_items() == params
        if body is not None:
            assert request.headers["content-type"] == "application/json"
            assert loads(request.content) == body
        else:
            assert request.content == b""
        return httpx.Response(status, json={"from": "development"})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handle_request)) as upstream:
        app.state.dependencies = GatewayDependencies(upstream, app.state.dependencies.urls)
        response = await gateway_client.request(method, path, params=params, json=body)
    assert response.status_code == status
    assert response.headers["content-type"] == "application/json"
    assert response.json() == {"from": "development"}


@pytest.mark.parametrize(
    ("failure", "status"),
    [(httpx.ConnectError("offline"), 503), (httpx.ReadTimeout("timed out"), 504)],
)
async def test_gateway_handles_development_transport_failure(gateway_client, failure, status):
    """
    Различить недоступность и таймаут Development
    """

    def handle_request(request: httpx.Request) -> httpx.Response:
        """
        Воспроизвести сбой соединения с Development
        """
        raise failure

    async with httpx.AsyncClient(transport=httpx.MockTransport(handle_request)) as upstream:
        app.state.dependencies = GatewayDependencies(upstream, app.state.dependencies.urls)
        response = await gateway_client.get("/projects")
    assert response.status_code == status


async def test_gateway_marks_services_without_url_disabled(monkeypatch):
    """
    Сервис без адреса отмечен disabled и не опрашивается, остальные проверяются как обычно
    """
    for service in Service:
        monkeypatch.delenv(f"{service.name}_URL", raising=False)
    monkeypatch.setenv("DIARY_URL", "http://diary.test")
    visited = set()

    def handle_request(request: httpx.Request) -> httpx.Response:
        """
        Ответить здоровым статусом от имени запрошенного сервиса
        """
        service = request.url.host.removesuffix(".test")
        visited.add(service)
        return httpx.Response(200, json={"status": "ok", "service": service})

    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(transport=httpx.MockTransport(handle_request)) as upstream,
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://gateway"
        ) as client,
    ):
        urls = app.state.dependencies.urls
        app.dependency_overrides[get_dependencies] = lambda: GatewayDependencies(upstream, urls)
        try:
            response = await client.get("/check_all_services")
        finally:
            app.dependency_overrides.clear()
    assert response.status_code == 200
    expected = {service.value: {"status": "disabled"} for service in Service}
    expected["gateway"] = {"status": "ok"}
    expected["diary"] = {"status": "ok"}
    assert response.json() == expected
    assert visited == {"diary"}
