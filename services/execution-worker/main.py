"""
Сервис выполнения фоновых задач
"""

from fastapi import FastAPI

from services.common.health import health_router
from services.common.schemas.task import Task, TaskFailure, TaskSuccess

app = FastAPI()


def echo(task: Task):
    """
    Возвращает входные данные шага
    """
    return task.input


HANDLERS = {"echo": echo}


@app.post("/execute")
async def execute(task: Task) -> TaskSuccess | TaskFailure:
    """
    Выбирает обработчик шага по типу задачи и возвращает исход диспетчеру
    """
    if handler := HANDLERS.get(task.type):
        return TaskSuccess(result=handler(task))
    return TaskFailure(error="Неизвестный тип задачи")


app.include_router(health_router("execution-worker"))
