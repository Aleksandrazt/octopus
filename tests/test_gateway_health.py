from importlib import import_module

import httpx
import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def gateway_app(monkeypatch):
    """Задаёт тестовые адреса и загружает приложение Gateway."""
    service_names = [
        "DEVELOPMENT",
        "WORKFLOW",
        "PUBLICATIONS",
        "DIARY",
        "WISHLIST",
        "CREDENTIALS",
        "EXECUTION_WORKER",
        "TASK_MANAGER",
        "NOTIFICATIONS",
    ]

    for name in service_names:
        monkeypatch.setenv(
            f"{name}_URL",
            f"http://{name.lower().replace('_', '-')}.test",
        )

    return import_module("services.gateway.main").app


def test_gateway_health(gateway_app):
    """Gateway возвращает успешный ответ со своим именем."""
    with TestClient(gateway_app) as client:
        response = client.get("/health")

    assert response.status_code == 200
    assert response.headers["content-type"] == "application/json"
    assert response.json() == {
        "status": "ok",
        "service": "gateway",
    }


@pytest.mark.parametrize(
    ("method", "path", "status"),
    [
        ("POST", "/health", 405),
        ("POST", "/check_all_services", 405),
        ("GET", "/missing-route", 404),
    ],
)
def test_gateway_routing(gateway_app, method, path, status):
    """Gateway отклоняет запросы вне объявленного контракта маршрутов."""
    with TestClient(gateway_app) as client:
        response = client.request(method, path)

    assert response.status_code == status
    if status == 405:
        assert "GET" in response.headers["allow"]


def test_check_all_services(gateway_app, monkeypatch):
    """Gateway собирает статусы всех сервисов в единый ответ."""
    gateway_module = import_module("services.gateway.main")

    called_services = []

    async def fake_get_health(service):
        called_services.append(service.value)
        return gateway_module.HealthResponse(
            status="ok",
            service=service.value,
        )

    monkeypatch.setattr(
        gateway_module,
        "get_health",
        fake_get_health,
    )

    expected_services = {
        "development",
        "workflow",
        "publications",
        "diary",
        "wishlist",
        "credentials",
        "execution-worker",
        "task-manager",
        "notifications",
    }

    with TestClient(gateway_app) as client:
        response = client.get("/check_all_services")

    assert response.status_code == 200
    assert response.json() == {
        name: {"status": "ok"} for name in expected_services | {"gateway"}
    }

    assert sorted(called_services) == sorted(expected_services)


@pytest.mark.parametrize(
    ("scenario", "expected_status"),
    [
        ("ok", 200),
        ("connection_error", 503),
        ("timeout", 503),
        ("http_error", 502),
        ("invalid_json", 502),
        ("invalid_schema", 502),
        ("invalid_status", 502),
        ("wrong_service", 502),
    ],
)
def test_gateway_dependency_responses(
    gateway_app,
    monkeypatch,
    scenario,
    expected_status,
):
    """Gateway обрабатывает ответы и отказы зависимого сервиса."""
    health_module = import_module("services.gateway.utilit.service_health")
    constants = import_module("services.gateway.utilit.constant")

    target_service = constants.Service.DEVELOPMENT

    # Задаём адреса явно: модуль мог быть импортирован раньше.
    test_urls = {
        service: f"http://{service.value}.test" for service in constants.Service
    }
    monkeypatch.setattr(health_module, "SERVICE_URLS", test_urls)

    services_by_host = {
        f"{service.value}.test": service for service in constants.Service
    }

    def handle_request(request):
        assert request.method == "GET"
        assert request.url.path == "/health"

        service = services_by_host[request.url.host]

        if service == target_service:
            if scenario == "connection_error":
                raise httpx.ConnectError(
                    "Test connection failure",
                    request=request,
                )

            if scenario == "timeout":
                raise httpx.ReadTimeout(
                    "Test timeout",
                    request=request,
                )

            if scenario == "http_error":
                return httpx.Response(500)

            if scenario == "invalid_json":
                return httpx.Response(200, content=b"not json")

            if scenario == "invalid_schema":
                return httpx.Response(200, json={"status": "ok"})

            if scenario == "invalid_status":
                return httpx.Response(
                    200,
                    json={"status": "broken", "service": service.value},
                )

            if scenario == "wrong_service":
                return httpx.Response(
                    200,
                    json={"status": "ok", "service": "diary"},
                )

        return httpx.Response(
            200,
            json={"status": "ok", "service": service.value},
        )

    original_client = httpx.AsyncClient

    def make_client(*args, **kwargs):
        kwargs["transport"] = httpx.MockTransport(handle_request)
        return original_client(*args, **kwargs)

    monkeypatch.setattr(
        health_module.httpx,
        "AsyncClient",
        make_client,
    )

    with TestClient(gateway_app) as client:
        response = client.get("/check_all_services")

    assert response.status_code == expected_status

    if scenario == "ok":
        expected = {service.value: {"status": "ok"} for service in constants.Service}
        expected["gateway"] = {"status": "ok"}
        assert response.json() == expected
    else:
        expected_detail = {
            "connection_error": "development is unavailable",
            "timeout": "development is unavailable",
            "http_error": "development returned an error",
            "invalid_json": "Invalid response from development",
            "invalid_schema": "Invalid response from development",
            "invalid_status": "Invalid response from development",
            "wrong_service": "Invalid response from development",
        }
        assert response.json() == {
            "detail": expected_detail[scenario],
        }
