"""
Маршруты раздела «Перенос данных» в Gateway

Архивы и установщики весят гигабайты, поэтому загрузка и скачивание идут потоком.
Долгие выгрузка и импорт выполняются заданиями: Gateway только ставит их и читает
состояние, поэтому обычного бюджета ответа хватает.
"""

from http import HTTPStatus
from typing import Final

from services.gateway.passthrough import DELETE, GET, POST, Route, service_router
from services.gateway.service_name import Service

# Загрузка архива с проброшенного диска Windows: ответ приходит, когда файл записан целиком
UPLOAD_SECONDS: Final = 3600.0
# git status по репозиторию на проброшенном диске Windows идёт секунды, а не миллисекунды
INSTALLER_SOURCE_SECONDS: Final = 120.0
# Архив переноса данных с фото и видео дневника; тот же предел стоит в nginx интерфейса
UPLOAD_BYTES: Final = 100 * 1024**3

router = service_router(
    Service.EXPORTER,
    "Exporter",
    [
        Route("/exporter/blocks", GET),
        Route("/exporter/files", GET),
        Route(
            "/exporter/files",
            POST,
            HTTPStatus.CREATED,
            timeout=lambda: UPLOAD_SECONDS,
            stream=True,
            max_body_bytes=UPLOAD_BYTES,
        ),
        Route("/exporter/files/{name}", GET, stream=True),
        Route("/exporter/files/{name}", DELETE, HTTPStatus.NO_CONTENT),
        Route("/exporter/installer", GET, timeout=lambda: INSTALLER_SOURCE_SECONDS),
        Route("/exporter/jobs", GET),
        Route("/exporter/jobs", POST, HTTPStatus.ACCEPTED),
        Route("/exporter/jobs/{job_id}", GET),
    ],
)
