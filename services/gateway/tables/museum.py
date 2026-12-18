"""
Маршруты Gateway для Museum: работы, изображения и залы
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
    Service.MUSEUM,
    "Museum",
    [
        # Постоянные пути идут раньше /museum/works/{record_id}, иначе их перехватит чтение
        Route("/museum/overview", GET),
        Route("/museum/works/daily", GET),
        Route("/museum/works/random", GET),
        *crud_routes("/museum/works"),
        Route("/museum/works/{work_id}/images", POST, CREATED, stream=True),
        Route("/museum/images/{image_id}/content", GET, stream=True),
        Route("/museum/images/{image_id}", PATCH),
        Route("/museum/images/{image_id}", DELETE),
        Route("/museum/halls", GET),
        Route("/museum/halls", POST, CREATED),
        Route("/museum/halls/{hall_id}", GET),
        Route("/museum/halls/{hall_id}", PATCH),
        Route("/museum/halls/{hall_id}", DELETE),
        Route("/museum/halls/{hall_id}/works", POST),
        Route("/museum/halls/{hall_id}/works/{work_id}", PATCH),
        Route("/museum/halls/{hall_id}/works/{work_id}", DELETE),
    ],
)
