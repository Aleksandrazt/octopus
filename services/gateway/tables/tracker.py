"""
Маршруты Gateway для Tracker: фильмы, игры и книги с файлами
"""

from typing import Final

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

# После загрузки фильма Tracker читает его дорожки через ffprobe: ответ приходит не сразу
TRACKER_MEDIA_UPLOAD_SECONDS: Final = 300.0
# Tracker принимает фильм до 100 ГиБ (MAX_VIDEO_BYTES); запас — на поля multipart-формы
TRACKER_MEDIA_UPLOAD_BYTES: Final = 101 * 1024**3
# Tracker по очереди сверяет и переносит картинки публикации: на длинном посте это небыстро
TRACKER_MATERIALS_SECONDS: Final = 120.0

router = service_router(
    Service.TRACKER,
    "Tracker",
    [
        *crud_routes("/tracker/items"),
        Route("/tracker/items/{item_id}/images", POST, CREATED, stream=True),
        Route(
            "/tracker/items/{item_id}/media",
            POST,
            CREATED,
            timeout=lambda: TRACKER_MEDIA_UPLOAD_SECONDS,
            stream=True,
            max_body_bytes=TRACKER_MEDIA_UPLOAD_BYTES,
        ),
        Route("/tracker/media/{media_id}", PATCH),
        Route("/tracker/media/{media_id}", DELETE),
        Route("/tracker/media/{media_id}/listened", POST),
        Route("/tracker/media/{media_id}/content", GET, stream=True),
        Route("/tracker/media/{media_id}/stream", GET, stream=True),
        Route("/tracker/media/{media_id}/subtitles/{stream}", GET, stream=True),
        Route("/tracker/items/{item_id}/diary-entry", POST, CREATED),
        Route("/tracker/items/{item_id}/publication-draft", POST, CREATED),
        Route("/tracker/features", GET),
        Route("/tracker/diary-links/sync", POST),
        Route("/tracker/publication-links/sync", POST),
        *(
            Route(
                f"/tracker/publications/{{publication_id}}/{materials}",
                method,
                timeout=lambda: TRACKER_MATERIALS_SECONDS,
            )
            for materials in ("materials", "item-materials")
            for method in (GET, POST)
        ),
        Route("/tracker/images/{image_id}/content", GET, stream=True),
        Route("/tracker/images/{image_id}", PATCH),
        Route("/tracker/images/{image_id}", DELETE),
        Route("/tracker/items/{item_id}/quotes", POST, CREATED),
        Route("/tracker/quotes/{quote_id}", PATCH),
        Route("/tracker/quotes/{quote_id}", DELETE),
        Route("/tracker/quotes/{quote_id}/diary-entry", POST, CREATED),
        Route("/tracker/items/{item_id}/notes", POST, CREATED),
        Route("/tracker/notes/{note_id}", PATCH),
        Route("/tracker/notes/{note_id}", DELETE),
        Route("/tracker/items/{item_id}/restart", POST, CREATED),
        Route("/tracker/import/livelib", POST, stream=True),
        Route("/tracker/creators", GET),
        Route("/tracker/creators/top", GET),
    ],
)
