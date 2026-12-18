"""
Маршруты личных разделов в Gateway

Wishlist, Notes, Museum, Care, Tracker, Diary, Credentials, Publications, Roadmap, Planner
и Telegram.

Внутренние маршруты выдачи секретов и наборов env сервисам (/internal/...) намеренно не открыты.
"""

from http import HTTPStatus
from typing import Final

from services.common.timeouts import (
    GATEWAY_RESPONSE_MARGIN_SECONDS,
    planner_calendar_timeout,
    planner_suggestions_timeout,
)
from services.gateway.passthrough import Route, service_router
from services.gateway.service_name import Service

GET: Final = ("GET",)
POST: Final = ("POST",)
PATCH: Final = ("PATCH",)
PUT: Final = ("PUT",)
DELETE: Final = ("DELETE",)
CREATED: Final = HTTPStatus.CREATED
# После загрузки фильма Tracker читает его дорожки через ffprobe: ответ приходит не сразу
TRACKER_MEDIA_UPLOAD_SECONDS: Final = 300.0
# Отправка в Telegram: сообщение, а для карточки трекера ещё и загрузка кадров
TELEGRAM_SEND_SECONDS: Final = 30.0
TELEGRAM_SHARE_ITEM_SECONDS: Final = 90.0


def crud_routes(prefix: str) -> list[Route]:
    """
    Стандартные маршруты списка, создания, чтения, изменения и массового удаления
    """
    return [
        Route(prefix, GET),
        Route(prefix, POST, CREATED),
        Route(f"{prefix}/bulk-delete", POST),
        Route(f"{prefix}/{{record_id}}", GET),
        Route(f"{prefix}/{{record_id}}", PATCH),
    ]


def planner_day_budget() -> float:
    """
    Бюджет ответа дня: календарь Apple ограничен своим бюджетом, дела из базы быстрые
    """
    return planner_calendar_timeout() + GATEWAY_RESPONSE_MARGIN_SECONDS


def planner_suggestions_budget() -> float:
    """
    Бюджет ответа подсказок: разделы опрашиваются параллельно, каждый в своём бюджете
    """
    return planner_suggestions_timeout() + GATEWAY_RESPONSE_MARGIN_SECONDS


wishlist = service_router(
    Service.WISHLIST,
    "Wishlist",
    [
        *crud_routes("/wishlist/items"),
        Route("/wishlist/categories", GET),
        Route("/wishlist/totals", GET),
    ],
)

notes = service_router(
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

tracker = service_router(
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
        ),
        Route("/tracker/media/{media_id}", PATCH),
        Route("/tracker/media/{media_id}", DELETE),
        Route("/tracker/media/{media_id}/content", GET, stream=True),
        Route("/tracker/media/{media_id}/stream", GET, stream=True),
        Route("/tracker/media/{media_id}/subtitles/{stream}", GET, stream=True),
        Route("/tracker/items/{item_id}/diary-entry", POST, CREATED),
        Route("/tracker/items/{item_id}/publication-draft", POST, CREATED),
        Route("/tracker/features", GET),
        Route("/tracker/diary-links/sync", POST),
        Route("/tracker/publication-links/sync", POST),
        Route("/tracker/images/{image_id}/content", GET, stream=True),
        Route("/tracker/images/{image_id}", PATCH),
        Route("/tracker/images/{image_id}", DELETE),
        Route("/tracker/items/{item_id}/quotes", POST, CREATED),
        Route("/tracker/quotes/{quote_id}", PATCH),
        Route("/tracker/quotes/{quote_id}", DELETE),
        Route("/tracker/quotes/{quote_id}/diary-entry", POST, CREATED),
        Route("/tracker/import/livelib", POST, stream=True),
        Route("/tracker/creators/top", GET),
    ],
)

diary = service_router(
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

credentials = service_router(
    Service.CREDENTIALS,
    "Credentials",
    [
        # Постоянные пути идут раньше /credentials/{record_id}, иначе их перехватит чтение записи
        Route("/credentials/groups", GET),
        Route("/credentials/export", GET),
        Route("/credentials/import", POST),
        *crud_routes("/credentials/env-sets"),
        Route("/credentials/env-sets/{env_set_id}/reveal", POST),
        *crud_routes("/credentials"),
        Route("/credentials/{secret_id}/reveal", POST),
    ],
)

publications = service_router(
    Service.PUBLICATIONS,
    "Publications",
    [
        # Постоянные пути идут раньше /publications/{record_id}, иначе их перехватит чтение
        Route("/publications/features", GET),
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

museum = service_router(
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

care = service_router(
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

roadmap = service_router(
    Service.ROADMAP,
    "Roadmap",
    [
        Route("/roadmap", GET),
        Route("/roadmap/import", POST),
        Route("/roadmap/export", GET),
        *(
            route
            for collection in ("parts", "sections", "items")
            for route in (
                Route(f"/roadmap/{collection}", POST, CREATED),
                Route(f"/roadmap/{collection}/{{record_id}}", PATCH),
                Route(f"/roadmap/{collection}/{{record_id}}", DELETE),
            )
        ),
    ],
)

planner = service_router(
    Service.PLANNER,
    "Planner",
    [
        Route("/planner/days/{day}", GET, timeout=planner_day_budget),
        Route("/planner/days/{day}/calendar-sync", POST, timeout=planner_day_budget),
        Route("/planner/suggestions", GET, timeout=planner_suggestions_budget),
        Route("/planner/items", POST, CREATED),
        Route("/planner/items/{item_id}", PATCH),
        Route("/planner/items/{item_id}", DELETE),
        Route("/planner/routines", GET),
        Route("/planner/routines", POST, CREATED),
        Route("/planner/routines/{routine_id}", GET),
        Route("/planner/routines/{routine_id}", PATCH),
        Route("/planner/routines/{routine_id}", DELETE),
        Route("/planner/templates", GET),
        Route("/planner/templates", POST, CREATED),
        Route("/planner/templates/{template_id}", DELETE),
    ],
)


def telegram_day_budget() -> float:
    """
    Бюджет отправки дня: сначала собрать день с календарём, затем отправить в Telegram
    """
    return planner_day_budget() + TELEGRAM_SEND_SECONDS


telegram = service_router(
    Service.TELEGRAM,
    "Telegram",
    [
        Route("/telegram/status", GET),
        Route("/telegram/journal", GET),
        Route("/telegram/messages", POST, timeout=lambda: TELEGRAM_SEND_SECONDS),
        Route("/telegram/share/day", POST, timeout=telegram_day_budget),
        Route(
            "/telegram/share/tracker-items/{item_id}",
            POST,
            timeout=lambda: TELEGRAM_SHARE_ITEM_SECONDS,
        ),
    ],
)
