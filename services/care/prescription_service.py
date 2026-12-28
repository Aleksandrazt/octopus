"""
Сценарии назначений врача: записи и фотографии бумажных назначений
"""

from collections.abc import AsyncIterable, Callable, Sequence
from typing import override
from uuid import UUID, uuid4

from services.care.contracts import PrescriptionData, Prescriptions, PrescriptionStores
from services.care.schema.prescription import (
    CreatePrescription,
    ImageSlot,
    PrescriptionFilter,
    UpdatePrescription,
)
from services.common.crud import CrudService
from services.common.db.transactions import Transactions
from services.common.db.unit_of_work import UnitOfWork
from services.common.files import (
    MediaFiles,
    StoredContent,
    StoredFile,
    UploadRules,
    save_then_record,
)


class PrescriptionNotFoundError(LookupError):
    """
    Назначения нет: к нему нельзя добавить фотографию
    """


class PrescriptionService[Session](
    CrudService[
        Session,
        PrescriptionData,
        CreatePrescription,
        UpdatePrescription,
        PrescriptionFilter,
        Prescriptions,
    ]
):
    """
    Управление назначениями врача и их фотографиями
    """

    def __init__(
        self,
        engine: Transactions[Session],
        stores_factory: Callable[[Session], PrescriptionStores],
        files: MediaFiles,
        max_image_bytes: int,
    ) -> None:
        """
        Сохранить движок, фабрику репозиториев, хранилище файлов и предел размера фотографии
        """
        super().__init__(engine, lambda session: stores_factory(session).prescriptions)
        self._stores = UnitOfWork(engine, stores_factory)
        self._files = files
        self._max_image_bytes = max_image_bytes

    @override
    async def delete_many(self, record_ids: Sequence[UUID]) -> int:
        """
        Удалить назначения вместе с файлами фотографий

        Блокировка дожидается фотографии, которая сейчас записывается: иначе её файл
        остался бы на диске после удаления метаданных.
        Файлы стираются после подтверждения транзакции: при сбое между шагами
        может остаться файл без метаданных, но не метаданные без файла.
        """
        async with self._stores() as stores:
            await stores.prescriptions.lock(record_ids)
            image_ids = await stores.prescriptions.image_ids(record_ids)
            deleted = await stores.prescriptions.delete_many(record_ids)
        await self._files.delete(str(image_id) for image_id in image_ids)
        return deleted

    async def add_image(self, prescription_id: UUID, chunks: AsyncIterable[bytes]) -> UUID:
        """
        Сохранить фотографию в конец назначения
        """
        image_id = uuid4()

        async def record(stored: StoredFile) -> UUID:
            """
            Записать метаданные; назначение блокируется, чтобы два файла не заняли одно место
            """
            async with self._stores() as stores:
                if not await stores.images.lock_owner(prescription_id):
                    raise PrescriptionNotFoundError(prescription_id)
                await stores.images.create(
                    ImageSlot(
                        id_=image_id,
                        prescription_id=prescription_id,
                        content_type=stored.content_type,
                        size=stored.size,
                        position=await stores.images.next_position(prescription_id),
                    )
                )
            return image_id

        return await save_then_record(
            self._files,
            str(image_id),
            chunks,
            UploadRules.images(self._max_image_bytes),
            record,
        )

    async def image_content(self, image_id: UUID) -> StoredContent | None:
        """
        Найти файл фотографии и его тип
        """
        async with self._stores() as stores:
            image = await stores.images.get(image_id)
        if image is None:
            return None
        return await self._files.content(str(image.id_), image.content_type)

    async def delete_image(self, image_id: UUID) -> bool:
        """
        Удалить фотографию и её файл
        """
        async with self._stores() as stores:
            if not await stores.images.delete_many([image_id]):
                return False
        await self._files.delete([str(image_id)])
        return True
