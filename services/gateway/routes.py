"""
Регистрация маршрутов сервисов Gateway

Каждый модуль пакета services.gateway.tables описывает маршруты одного сервиса в
переменной router. Новый сервис подключается новым модулем, без правки этого файла.
"""

from importlib import import_module
from pkgutil import iter_modules
from typing import Final

from fastapi import APIRouter

from services.gateway import tables

TABLE_ROUTER: Final = "router"


def table_routers() -> list[APIRouter]:
    """
    Таблицы маршрутов всех модулей пакета tables в алфавитном порядке
    """
    modules = sorted(module.name for module in iter_modules(tables.__path__))
    return [getattr(import_module(f"{tables.__name__}.{name}"), TABLE_ROUTER) for name in modules]


router = APIRouter()
for table in table_routers():
    router.include_router(table)
