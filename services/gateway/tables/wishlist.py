"""
Маршруты Gateway для Wishlist: список покупок
"""

from services.gateway.passthrough import (
    GET,
    Route,
    crud_routes,
    service_router,
)
from services.gateway.service_name import Service

router = service_router(
    Service.WISHLIST,
    "Wishlist",
    [
        *crud_routes("/wishlist/items"),
        Route("/wishlist/categories", GET),
        Route("/wishlist/totals", GET),
    ],
)
