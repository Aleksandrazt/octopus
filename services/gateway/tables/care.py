"""
Маршруты Gateway для Care: уход за кожей, лекарства, рецепты и назначения врача
"""

from services.gateway.passthrough import (
    CREATED,
    DELETE,
    GET,
    POST,
    PUT,
    Route,
    crud_routes,
    service_router,
)
from services.gateway.service_name import Service

router = service_router(
    Service.CARE,
    "Care",
    [
        Route("/care/skin/schedule", GET),
        Route("/care/skin/schedule/{weekday}/{period}", PUT),
        Route("/care/days/{day}", GET),
        *crud_routes("/care/skin/products"),
        *crud_routes("/care/medicines"),
        Route("/care/medicines/{medicine_id}/intakes", PUT),
        *crud_routes("/care/recipes"),
        *crud_routes("/care/prescriptions"),
        Route("/care/prescriptions/{prescription_id}/images", POST, CREATED, stream=True),
        Route("/care/prescription-images/{image_id}/content", GET, stream=True),
        Route("/care/prescription-images/{image_id}", DELETE),
    ],
)
