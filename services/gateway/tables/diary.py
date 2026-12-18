"""
Маршруты Gateway для Diary: записи, фото и шаблоны
"""

from services.gateway.passthrough import (
    CREATED,
    DELETE,
    GET,
    PATCH,
    POST,
    Route,
    crud_routes,
    service_router,
)
from services.gateway.service_name import Service

router = service_router(
    Service.DIARY,
    "Diary",
    [
        *crud_routes("/diary/entries"),
        Route("/diary/entries/{entry_id}/photos", POST, CREATED, stream=True),
        Route("/diary/calendar", GET),
        Route("/diary/memories/on-this-day", GET),
        Route("/diary/memories/random", GET),
        Route("/diary/tags", GET),
        Route("/diary/photos", GET),
        Route("/diary/photos/{photo_id}/content", GET, stream=True),
        Route("/diary/photos/{photo_id}", PATCH),
        Route("/diary/photos/{photo_id}", DELETE),
        Route("/diary/templates", GET),
        Route("/diary/templates", POST, CREATED),
        Route("/diary/templates/{template_id}", GET),
        Route("/diary/templates/{template_id}", PATCH),
        Route("/diary/templates/{template_id}", DELETE),
    ],
)
