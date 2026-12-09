"""
Сервис учётных данных
"""

from fastapi import FastAPI

from services.common.constant.enums import Service
from services.common.health import health_router

app = FastAPI()


app.include_router(health_router(Service.CREDENTIALS))
