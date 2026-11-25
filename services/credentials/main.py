"""
Сервис учётных данных
"""

from fastapi import FastAPI

from services.common.health import health_router

app = FastAPI()


app.include_router(health_router("credentials"))
