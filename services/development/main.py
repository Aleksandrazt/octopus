"""
Точка входа в сервис разработки
"""

from fastapi import FastAPI

from services.common.constant.response import HealthResponse

app = FastAPI()


@app.get("/health")
async def health() -> HealthResponse:
    """
    Проверка что сервис работает
    """
    return HealthResponse(status="ok", service="development")
