from importlib import import_module

import pytest
from fastapi.testclient import TestClient

SERVICES = [
    ("services.development.main", "development"),
    ("services.workflow.main", "workflow"),
    ("services.publications.main", "publications"),
    ("services.diary.main", "diary"),
    ("services.wishlist.main", "wishlist"),
    ("services.credentials.main", "credentials"),
    ("services.execution-worker.main", "execution-worker"),
]


@pytest.mark.parametrize(("module_path", "service_name"), SERVICES)
def test_health(module_path, service_name):
    """Сервис возвращает успешный ответ со своим именем."""
    module = import_module(module_path)

    with TestClient(module.app) as client:
        response = client.get("/health")

    assert response.status_code == 200
    assert response.headers["content-type"] == "application/json"
    assert response.json() == {
        "status": "ok",
        "service": service_name,
    }


@pytest.mark.parametrize(("module_path", "service_name"), SERVICES)
@pytest.mark.parametrize(
    ("method", "path", "status"),
    [("POST", "/health", 405), ("GET", "/missing-route", 404)],
)
def test_health_routing(module_path, service_name, method, path, status):
    """Приложение отклоняет неподдерживаемые методы и неизвестные маршруты."""
    with TestClient(import_module(module_path).app) as client:
        response = client.request(method, path)

    assert response.status_code == status
    if status == 405:
        assert "GET" in response.headers["allow"]
