"""
Сервис выполнения фоновых задач
"""

from fastapi import FastAPI

from services.common.constant.enums import TaskStatus
from services.common.health import health_router
from services.common.schemas.task import Task

app = FastAPI()


def echo(task: Task):
    """
    Возвращает входные данные шага
    """
    return task.input


HANDLERS = {"echo": echo}


@app.post("/execute")
async def execute(task: Task):
    """
    Выбирает обработчик шага по типу задачи и возвращает исход диспетчеру
    """
    if handler := HANDLERS.get(task.type):
        return {"status": TaskStatus.SUCCEEDED, "result": handler(task)}
    return {"status": TaskStatus.FAILED, "error": "Неизвестный тип задачи"}


app.include_router(health_router("execution-worker"))
