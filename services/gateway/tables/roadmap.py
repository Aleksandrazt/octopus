"""
Маршруты Gateway для Roadmap: планы и баги «Осьминога» и других проектов со скриншотами
"""

from services.gateway.passthrough import (
    CREATED,
    DELETE,
    GET,
    PATCH,
    POST,
    Route,
    service_router,
)
from services.gateway.service_name import Service

router = service_router(
    Service.ROADMAP,
    "Roadmap",
    [
        Route("/roadmap", GET),
        Route("/roadmap/export", GET),
        Route("/roadmap/projects", GET),
        Route("/roadmap/projects", POST, CREATED),
        Route("/roadmap/projects/{project_id}", GET),
        Route("/roadmap/projects/{project_id}", PATCH),
        Route("/roadmap/projects/{project_id}", DELETE),
        Route("/roadmap/projects/{project_id}/export", GET),
        Route("/roadmap/projects/{project_id}/areas", POST, CREATED),
        Route("/roadmap/projects/{project_id}/areas/{area_id}", PATCH),
        Route("/roadmap/projects/{project_id}/areas/{area_id}", DELETE),
        Route("/roadmap/tasks", POST, CREATED),
        Route("/roadmap/tasks/{task_id}", PATCH),
        Route("/roadmap/tasks/{task_id}", DELETE),
        Route("/roadmap/tasks/{task_id}/images", POST, CREATED, stream=True),
        Route("/roadmap/images/{image_id}/content", GET, stream=True),
        Route("/roadmap/images/{image_id}", DELETE),
    ],
)
