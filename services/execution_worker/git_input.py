"""
Проверка аргументов задач Git
"""

from uuid import UUID

from services.common.schemas.task import Task
from services.execution_worker.git_cli import GitOperationError


def required_text(task: Task, key: str) -> str:
    """
    Читает обязательный строковый аргумент
    """
    value = task.input.get(key)
    if not isinstance(value, str) or not value or "\0" in value:
        raise GitOperationError(f"Укажи {key}")
    return value


def required_uuid(task: Task, key: str, error: str) -> UUID:
    """
    Читает обязательный аргумент с UUID в строковом виде
    """
    value = task.input.get(key)
    if not isinstance(value, str):
        raise GitOperationError(error)
    try:
        return UUID(value)
    except ValueError as exc:
        raise GitOperationError(error) from exc


def branch_name(task: Task, key: str) -> str:
    """
    Читает имя ветки без специальных выражений переключения
    """
    name = required_text(task, key)
    if name.startswith("-") or "@" in name or name == "HEAD":
        raise GitOperationError(f"Недопустимое имя ветки в {key}")
    return name


def stash_ref(task: Task) -> str:
    """
    Формирует ссылку на запись stash из её номера
    """
    index = task.input.get("index")
    if type(index) is not int or index < 0:
        raise GitOperationError("index должен быть неотрицательным целым числом")
    return f"stash@{{{index}}}"
