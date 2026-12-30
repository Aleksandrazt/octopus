"""
Маршруты Gateway для Publications: заготовки постов, иллюстрации и версии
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
    Service.PUBLICATIONS,
    "Publications",
    [
        # Постоянные пути идут раньше /publications/{record_id}, иначе их перехватит чтение
        Route("/publications/features", GET),
        Route("/publications/tags", GET),
        Route("/publications/source-types", GET),
        Route("/publications/diary-links/sync", POST),
        *crud_routes("/publications"),
        Route("/publications/{publication_id}/publish", POST),
        Route("/publications/{publication_id}/diary-entry", POST, CREATED),
        Route("/publications/{publication_id}/illustrations", POST, CREATED, stream=True),
        Route("/publications/illustrations/{illustration_id}/content", GET, stream=True),
        Route("/publications/illustrations/{illustration_id}", PATCH),
        Route("/publications/illustrations/{illustration_id}", DELETE),
        Route("/publications/{publication_id}/quotes", POST, CREATED),
        Route("/publications/quotes/{quote_id}", PATCH),
        Route("/publications/quotes/{quote_id}", DELETE),
        Route("/publications/{publication_id}/versions", GET),
        Route("/publications/{publication_id}/versions", POST, CREATED),
        Route("/publications/versions/{version_id}/restore", POST),
    ],
)
