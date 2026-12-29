"""
Маршруты Gateway для Moodboards: мудборды и папки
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
    Service.MOODBOARDS,
    "Moodboards",
    [
        Route("/moodboards/boards", GET),
        # Картинка приходит вместе с полями мудборда, поэтому создание идёт потоком
        Route("/moodboards/boards", POST, CREATED, stream=True),
        Route("/moodboards/boards/bulk-delete", POST),
        Route("/moodboards/boards/{board_id}", GET),
        Route("/moodboards/boards/{board_id}", PATCH),
        Route("/moodboards/boards/{board_id}/content", GET, stream=True),
        Route("/moodboards/folders", GET),
        Route("/moodboards/folders", POST, CREATED),
        Route("/moodboards/folders/{folder_id}", PATCH),
        Route("/moodboards/folders/{folder_id}", DELETE),
    ],
)
