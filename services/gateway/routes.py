"""
Регистрация маршрутов сервисов Gateway
"""

from fastapi import APIRouter

from services.gateway.development import (
    bitrix_groups_router,
    bitrix_router,
    task_marks_router,
)
from services.gateway.development import router as development
from services.gateway.exporter import exporter
from services.gateway.personal import (
    care,
    credentials,
    diary,
    museum,
    notes,
    planner,
    publications,
    roadmap,
    telegram,
    tracker,
    wishlist,
)
from services.gateway.workflow import router as workflow

router = APIRouter()
router.include_router(development)
router.include_router(bitrix_router)
router.include_router(bitrix_groups_router)
router.include_router(task_marks_router)
router.include_router(workflow)
router.include_router(exporter)
for personal_router in (
    wishlist,
    notes,
    museum,
    care,
    tracker,
    diary,
    credentials,
    publications,
    roadmap,
    planner,
    telegram,
):
    router.include_router(personal_router)
