"""
Тесты HTTP-проверок состояния Python-сервисов
"""

from base64 import urlsafe_b64encode
from contextlib import AsyncExitStack
from importlib import import_module

import httpx
import pytest

from services.gateway.service_name import Service

pytestmark = pytest.mark.anyio

SERVICES = [
    (f"services.{service.value.replace('-', '_')}.main", service.value)
    for service in Service
    if service != Service.TASK_MANAGER
]


@pytest.mark.parametrize(("module_path", "service_name"), SERVICES)
async def test_health(module_path, service_name, development_settings):
    """
    Сервис возвращает успешный ответ со своим именем
    """
    module = import_module(module_path)

    async with AsyncExitStack() as stack:
        await stack.enter_async_context(module.app.router.lifespan_context(module.app))
        client = await stack.enter_async_context(
            httpx.AsyncClient(transport=httpx.ASGITransport(app=module.app), base_url="http://test")
        )
        response = await client.get("/health")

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
async def test_health_routing(
    module_path, service_name, method, path, status, development_settings
):
    """
    Приложение отклоняет неподдерживаемые методы и неизвестные маршруты
    """
    app = import_module(module_path).app
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        response = await client.request(method, path)

    assert response.status_code == status
    if status == 405:
        assert "GET" in response.headers["allow"]


@pytest.fixture
def development_settings(monkeypatch, tmp_path):
    """
    Передать настройки для старта без соединения с базой и с временными каталогами файлов
    """
    for name, value in {
        "DB_HOST": "127.0.0.1",
        "DB_PORT": "5432",
        "DB_NAME": "development_test",
        "DB_USER": "development",
        "DB_PASSWORD": "test",
        "FILES_DIR": str(tmp_path),
        "MEDIA_DIR": str(tmp_path / "media"),
        "CREDENTIALS_KEYS": f"k1:{urlsafe_b64encode(bytes(32)).decode()}",
        # Экспортер подключается к базе от администратора и держит архивы в своём каталоге
        "POSTGRES_DB": "conductor_test",
        "POSTGRES_USER": "admin",
        "POSTGRES_PASSWORD": "test",
        "EXPORT_DIR": str(tmp_path / "exports"),
    }.items():
        monkeypatch.setenv(name, value)
