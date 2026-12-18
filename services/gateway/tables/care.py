"""
Маршруты Gateway для Care: уход за кожей, лекарства и рецепты
"""

from services.gateway.passthrough import (
    GET,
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
    ],
)
