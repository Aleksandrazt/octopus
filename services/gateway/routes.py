"""
Регистрация маршрутов сервисов Gateway
"""

from fastapi import APIRouter

from services.gateway.development import bitrix_router, runs_router
from services.gateway.development import router as development
from services.gateway.workflow import router as workflow

router = APIRouter()
router.include_router(development)
router.include_router(bitrix_router)
router.include_router(runs_router)
router.include_router(workflow)
