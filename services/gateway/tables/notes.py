"""
Маршруты Gateway для Notes: заметки, папки и шаги планов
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
    Service.NOTES,
    "Notes",
    [
        *crud_routes("/notes/items"),
        Route("/notes/items/{note_id}/steps", POST, CREATED),
        Route("/notes/steps/{step_id}", PATCH),
        Route("/notes/steps/{step_id}", DELETE),
        Route("/notes/folders", GET),
        Route("/notes/folders", POST, CREATED),
        Route("/notes/folders/{folder_id}", PATCH),
        Route("/notes/folders/{folder_id}", DELETE),
        Route("/notes/tags", GET),
        Route("/notes/inbox", GET),
        Route("/notes/features", GET),
        Route("/notes/items/{note_id}/publication-draft", POST, CREATED),
        Route("/notes/publication-links/sync", POST),
    ],
)
