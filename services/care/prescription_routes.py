"""
Маршруты назначений врача и их фотографий
"""

from http import HTTPStatus
from typing import Annotated, Final
from uuid import UUID

from fastapi import APIRouter, Depends, File, UploadFile
from fastapi.responses import FileResponse

from services.care.prescription_service import PrescriptionService
from services.care.schema.prescription import (
    CreatePrescription,
    PrescriptionListQuery,
    PrescriptionPage,
    ReadPrescription,
    UpdatePrescription,
)
from services.common.crud_routes import CrudSchemas, crud_router
from services.common.dependencies import state_dependency
from services.common.file_responses import image_response
from services.common.responses import not_found, ok
from services.common.schemas.response import OperationStatus
from services.common.schemas.schema import CreatedRecord
from services.common.uploads import upload_chunks

PRESCRIPTION_NOT_FOUND: Final = "Назначение не найдено"
IMAGE_NOT_FOUND: Final = "Фотография не найдена"
PRESCRIPTIONS: Final = "/prescriptions"
IMAGES: Final = "/prescription-images"

get_prescription_service = state_dependency("prescription_service", PrescriptionService)
PrescriptionDependency = Annotated[PrescriptionService, Depends(get_prescription_service)]


def prescription_router(prefix: str, tag: str) -> APIRouter:
    """
    Собрать маршруты назначений и фотографий под общим префиксом раздела
    """
    router = APIRouter(prefix=prefix, tags=[tag])

    @router.post(f"{PRESCRIPTIONS}/{{prescription_id}}/images", status_code=HTTPStatus.CREATED)
    async def add_image(
        prescription_id: UUID,
        file: Annotated[UploadFile, File()],
        service: PrescriptionDependency,
    ) -> CreatedRecord:
        """
        Прикрепить фотографию к назначению; она встаёт последней
        """
        return CreatedRecord(id=await service.add_image(prescription_id, upload_chunks(file)))

    @router.get(f"{IMAGES}/{{image_id}}/content")
    async def image_content(image_id: UUID, service: PrescriptionDependency) -> FileResponse:
        """
        Отдать файл фотографии
        """
        return image_response(await service.image_content(image_id), IMAGE_NOT_FOUND)

    @router.delete(f"{IMAGES}/{{image_id}}")
    async def delete_image(image_id: UUID, service: PrescriptionDependency) -> OperationStatus:
        """
        Удалить фотографию
        """
        if not await service.delete_image(image_id):
            raise not_found(IMAGE_NOT_FOUND)
        return ok()

    router.include_router(
        crud_router(
            PRESCRIPTIONS,
            tag,
            get_prescription_service,
            CrudSchemas(
                CreatePrescription,
                UpdatePrescription,
                PrescriptionListQuery,
                ReadPrescription,
                PrescriptionPage,
            ),
            PRESCRIPTION_NOT_FOUND,
        )
    )
    return router
