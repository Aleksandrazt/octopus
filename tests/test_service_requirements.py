"""
Каждый Python-сервис объявляет в requirements.txt все сторонние пакеты, которые
импортирует его код вместе с общими модулями services.common
"""

import ast
import sys
from collections.abc import Iterator
from functools import cache
from pathlib import Path
from typing import Final

import pytest

ROOT: Final = Path(__file__).resolve().parent.parent
SERVICES: Final = ROOT / "services"
PROJECT_PACKAGE: Final = "services"
# Имя модуля в import → пакет в requirements.txt
DISTRIBUTIONS: Final = {
    "alembic": "alembic",
    "cryptography": "cryptography",
    "fastapi": "fastapi",
    "starlette": "fastapi",
    "httpx": "httpx",
    "icalendar": "icalendar",
    "psycopg": "psycopg",
    "pydantic": "pydantic",
    "pydantic_core": "pydantic",
    "multipart": "python-multipart",
    "python_multipart": "python-multipart",
    "recurring_ical_events": "recurring-ical-events",
    "redis": "redis",
    "sqlalchemy": "sqlalchemy",
    "uvicorn": "uvicorn",
}
# Формы FastAPI разбирает python-multipart, хотя код его не импортирует: без пакета
# приложение падает при старте
FORM_PARAMETERS: Final = frozenset({"File", "Form", "UploadFile"})


def service_dirs() -> list[Path]:
    """
    Каталоги Python-сервисов со своим requirements.txt
    """
    return sorted(path.parent for path in SERVICES.glob("*/requirements.txt"))


def declared(requirements: Path) -> set[str]:
    """
    Имена пакетов из requirements.txt без версий и extras
    """
    names = set()
    for line in requirements.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#"):
            names.add(line.split("==")[0].split("[")[0].strip().lower())
    return names


def module_file(module: str) -> Path | None:
    """
    Файл модуля проекта по его имени: services.common.errors → services/common/errors.py
    """
    base = ROOT.joinpath(*module.split("."))
    for candidate in (base.with_suffix(".py"), base / "__init__.py"):
        if candidate.is_file():
            return candidate
    return None


def imported_modules(path: Path) -> Iterator[str]:
    """
    Абсолютные имена модулей, которые импортирует файл
    """
    for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
        if isinstance(node, ast.Import):
            yield from (alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.module and not node.level:
            if node.module == "fastapi" and FORM_PARAMETERS & {alias.name for alias in node.names}:
                yield "multipart"
            yield node.module
            # from services.common import files — files может быть подмодулем
            yield from (f"{node.module}.{alias.name}" for alias in node.names)


@cache
def file_imports(path: Path) -> tuple[frozenset[Path], frozenset[str]]:
    """
    Модули проекта и сторонние пакеты верхнего уровня, импортируемые файлом
    """
    project: set[Path] = set()
    third_party: set[str] = set()
    for module in imported_modules(path):
        top = module.split(".")[0]
        if top == PROJECT_PACKAGE:
            if found := module_file(module):
                project.add(found)
        elif top not in sys.stdlib_module_names:
            third_party.add(top)
    return frozenset(project), frozenset(third_party)


def third_party_imports(service: Path) -> set[str]:
    """
    Сторонние пакеты кода сервиса и всех модулей проекта, которые он импортирует
    """
    pending = [
        path
        for path in service.rglob("*.py")
        # Локальные окружения (.venv) не входят в образ сервиса
        if not any(part.startswith(".") for part in path.relative_to(service).parts)
    ]
    seen: set[Path] = set()
    packages: set[str] = set()
    while pending:
        path = pending.pop()
        if path in seen:
            continue
        seen.add(path)
        project, third_party = file_imports(path)
        packages |= third_party
        pending.extend(project - seen)
    return packages


@pytest.mark.parametrize("service", service_dirs(), ids=lambda path: path.name)
def test_requirements_cover_imports(service):
    """
    Все сторонние импорты сервиса и общих модулей объявлены в его requirements.txt
    """
    imports = third_party_imports(service)
    unknown = sorted(imports - DISTRIBUTIONS.keys())
    assert not unknown, f"добавь пакеты в DISTRIBUTIONS: {unknown}"
    missing = {DISTRIBUTIONS[name] for name in imports} - declared(service / "requirements.txt")
    assert not missing, f"{service.name}/requirements.txt: не хватает {sorted(missing)}"
