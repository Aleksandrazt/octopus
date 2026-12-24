"""
Сценарии командного центра: просмотр, правка планов и багов и выгрузка
"""

from collections.abc import AsyncIterable, Callable, Sequence
from uuid import UUID, uuid4

from services.common.db.transactions import Transactions
from services.common.db.unit_of_work import UnitOfWork
from services.common.files import (
    MediaFiles,
    StoredContent,
    StoredFile,
    UploadRules,
    save_then_record,
)
from services.roadmap.areas import OCTOPUS_AREAS, require_area
from services.roadmap.board import RoadmapData, TaskEntry, build_board, task_entry
from services.roadmap.contracts import ImageData, RoadmapStores, TaskData
from services.roadmap.export import render_markdown
from services.roadmap.limits import MAX_IMAGES_PER_TASK
from services.roadmap.schema import CreateTask, ImageSlot, UpdateTask


class TaskNotFoundError(LookupError):
    """
    Записи нет: к ней нельзя добавить скриншот
    """


class TooManyImagesError(ValueError):
    """
    У записи уже MAX_IMAGES_PER_TASK скриншотов
    """


def build_roadmap(records: Sequence[TaskData], images: Sequence[ImageData] = ()) -> RoadmapData:
    """
    Записи «Осьминога» по его сервисам в порядке перечисления
    """
    return build_board(OCTOPUS_AREAS, records, images)


class RoadmapService[Session]:
    """
    Управляет записями командного центра в одной транзакции на сценарий
    """

    def __init__(
        self,
        engine: Transactions[Session],
        stores_factory: Callable[[Session], RoadmapStores],
        files: MediaFiles,
        max_image_bytes: int,
    ) -> None:
        """
        Сохранить движок, фабрику хранилищ и каталог скриншотов
        """
        self._stores = UnitOfWork(engine, stores_factory)
        self._files = files
        self._max_image_bytes = max_image_bytes

    async def read(self) -> RoadmapData:
        """
        Вернуть сервисы и все записи по порядку
        """
        async with self._stores() as stores:
            return build_roadmap(
                await stores.tasks.of_project(None), await stores.images.of_project(None)
            )

    async def export(self) -> str:
        """
        Вернуть планы и баги в формате Markdown
        """
        return render_markdown(await self.read())

    async def create(self, record: CreateTask) -> UUID:
        """
        Добавить запись в свой сервис или часть проекта
        """
        async with self._stores() as stores:
            await require_area(stores, record.project_id, record.area)
            return (await stores.tasks.create(record)).id_

    async def task(self, task_id: UUID) -> TaskEntry | None:
        """
        Вернуть одну запись «Осьминога» или проекта; None, если её нет
        """
        async with self._stores() as stores:
            task = await stores.tasks.get(task_id)
            if task is None:
                return None
            images = await stores.images.of_task(task_id)
            return task_entry(task, task.area, [image.id_ for image in images])

    async def update(self, task_id: UUID, record: UpdateTask) -> bool:
        """
        Изменить текст или отметку, переставить или перенести запись в другой сервис
        """
        async with self._stores() as stores:
            task = await stores.tasks.get(task_id)
            if task is None:
                return False
            if "area" in record.model_fields_set:
                await require_area(stores, task.project_id, record.area)
            return await stores.tasks.update(task_id, record) is not None

    async def delete(self, task_id: UUID) -> bool:
        """
        Удалить запись вместе с файлами её скриншотов
        """
        async with self._stores() as stores:
            images = await stores.images.of_task(task_id)
            if not await stores.tasks.delete(task_id):
                return False
        await self._files.delete(str(image.id_) for image in images)
        return True

    async def add_image(self, task_id: UUID, chunks: AsyncIterable[bytes]) -> UUID:
        """
        Сохранить скриншот в конец записи

        Файл пишется первым: метаданные не ссылаются на отсутствующий файл.
        """
        image_id = uuid4()

        async def record(stored: StoredFile) -> UUID:
            """
            Записать метаданные; запись блокируется, чтобы два файла не заняли одно место
            """
            async with self._stores() as stores:
                if not await stores.tasks.locked(task_id):
                    raise TaskNotFoundError(task_id)
                if len(await stores.images.of_task(task_id)) >= MAX_IMAGES_PER_TASK:
                    raise TooManyImagesError(task_id)
                await stores.images.create(
                    ImageSlot(
                        id_=image_id,
                        task_id=task_id,
                        content_type=stored.content_type,
                        size=stored.size,
                        position=await stores.images.next_position(task_id),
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
        Найти файл скриншота и его тип; без файла на диске скриншота нет
        """
        async with self._stores() as stores:
            image = await stores.images.get(image_id)
        if image is None:
            return None
        return await self._files.content(str(image.id_), image.content_type)

    async def delete_image(self, image_id: UUID) -> bool:
        """
        Удалить скриншот и его файл
        """
        async with self._stores() as stores:
            if not await stores.images.delete(image_id):
                return False
        await self._files.delete([str(image_id)])
        return True
