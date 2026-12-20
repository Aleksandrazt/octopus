"""
Маршруты Gateway для Diary: записи, фото и шаблоны
"""

from typing import Final

from services.gateway.passthrough import (
    CREATED,
    DELETE,
    GET,
    PATCH,
    POST,
    PUT,
    Route,
    crud_routes,
    service_router,
)
from services.gateway.service_name import Service

# Diary принимает видео до 500 МиБ (MAX_VIDEO_BYTES); запас — на поля multipart-формы
PHOTO_UPLOAD_BYTES: Final = 520 * 1024 * 1024

router = service_router(
    Service.DIARY,
    "Diary",
    [
        *crud_routes("/diary/entries"),
        Route(
            "/diary/entries/{entry_id}/photos",
            POST,
            CREATED,
            stream=True,
            max_body_bytes=PHOTO_UPLOAD_BYTES,
        ),
        Route("/diary/calendar", GET),
        Route("/diary/memories/on-this-day", GET),
        Route("/diary/memories/random", GET),
        Route("/diary/tags", GET),
        Route("/diary/photos", GET),
        Route("/diary/photos/{photo_id}/content", GET, stream=True),
        Route("/diary/photos/{photo_id}", PATCH),
        Route("/diary/photos/{photo_id}/day-cover", PUT),
        Route("/diary/photos/{photo_id}", DELETE),
        Route("/diary/templates", GET),
        Route("/diary/templates", POST, CREATED),
        Route("/diary/templates/{template_id}", GET),
        Route("/diary/templates/{template_id}", PATCH),
        Route("/diary/templates/{template_id}", DELETE),
    ],
)
