"""
Маршруты Gateway для Credentials: записи и наборы env

Внутренние маршруты выдачи секретов и наборов env сервисам (/internal/...) намеренно не
открыты.
"""

from services.gateway.passthrough import (
    GET,
    POST,
    Route,
    crud_routes,
    service_router,
)
from services.gateway.service_name import Service

router = service_router(
    Service.CREDENTIALS,
    "Credentials",
    [
        # Постоянные пути идут раньше /credentials/{record_id}, иначе их перехватит чтение записи
        Route("/credentials/groups", GET),
        Route("/credentials/export", GET),
        Route("/credentials/export/encrypted", POST),
        Route("/credentials/import", POST),
        Route("/credentials/import/encrypted", POST),
        *crud_routes("/credentials/env-sets"),
        Route("/credentials/env-sets/{env_set_id}/reveal", POST),
        *crud_routes("/credentials"),
        Route("/credentials/{secret_id}/reveal", POST),
    ],
)
