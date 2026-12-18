"""
Сценарии личного музея: работы с изображениями, обзор коллекции, работа дня и залы
"""

from collections.abc import AsyncIterable, Callable, Sequence
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from typing import Final
from uuid import UUID, uuid4

from services.common.crud import CrudService, PageSlice
from services.common.db.transactions import Transactions
from services.common.db.unit_of_work import UnitOfWork
from services.common.files import MediaFiles, StoredFile, UploadRules, save_then_record
from services.common.schemas.sorting import SortField, SortSpec
from services.museum.contracts import (
    ExhibitData,
    GroupRow,
    HallData,
    MuseumStores,
    WorkData,
    Works,
)
from services.museum.daily import daily_offset
from services.museum.era import century_of
from services.museum.schema.hall import (
    CreateHall,
    HangWork,
    StoredHall,
    UpdateHall,
    UpdateHangedWork,
)
from services.museum.schema.overview import Group, Overview
from services.museum.schema.work import (
    CreateWork,
    ImageSlot,
    StoredWork,
    StoredWorkChange,
    UpdateImage,
    UpdateWork,
    WorkFilter,
)

ERA: Final = "era"


class WorkNotFoundError(LookupError):
    """
    Работа не найдена
    """

    def __str__(self) -> str:
        """
        Текст ответа API без внутренних идентификаторов
        """
        return "Работа не найдена"


class HallNotFoundError(LookupError):
    """
    Зал не найден
    """

    def __str__(self) -> str:
        """
        Текст ответа API без внутренних идентификаторов
        """
        return "Зал не найден"


@dataclass(frozen=True, slots=True)
class ImageContent:
    """
    Файл изображения и его MIME-тип
    """

    path: Path
    content_type: str


@dataclass(frozen=True, slots=True)
class HallSummaryData:
    """
    Зал с числом работ и изображением-обложкой
    """

    hall: HallData
    works: int
    cover_image_id: UUID | None


@dataclass(frozen=True, slots=True)
class HallExhibition:
    """
    Зал вместе с работами по порядку развески
    """

    summary: HallSummaryData
    exhibits: list[tuple[ExhibitData, WorkData]]


def groups[KeyT](rows: Sequence[GroupRow]) -> list[Group[KeyT]]:
    """
    Перевести строки группировки в группы обзора
    """
    return [Group[KeyT](key=key, count=count, cover_image_id=cover) for key, count, cover in rows]


def with_century(record: UpdateWork) -> StoredWorkChange:
    """
    Пересчитать век, если в изменении есть год или эпоха; иначе век не трогать
    """
    change = StoredWorkChange.model_validate(record.model_dump(exclude_unset=True))
    if ERA in record.model_fields_set:
        change.century = century_of(record.era)
    return change


class WorkService[Session]:
    """
    Работы коллекции, их изображения и подборки для навигации
    """

    def __init__(
        self,
        engine: Transactions[Session],
        stores_factory: Callable[[Session], MuseumStores],
        files: MediaFiles,
        max_image_bytes: int,
    ) -> None:
        """
        Сохранить движок, фабрику репозиториев, хранилище файлов и предел размера изображения
        """
        self._stores = UnitOfWork(engine, stores_factory)
        self._crud = CrudService[
            Session, WorkData, StoredWork, StoredWorkChange, WorkFilter, Works
        ](engine, lambda session: stores_factory(session).works)
        self._files = files
        self._max_image_bytes = max_image_bytes

    async def create(self, record: CreateWork) -> UUID:
        """
        Добавить работу и вернуть её UUID; век вычисляется из года или эпохи
        """
        stored = StoredWork(**record.model_dump(), century=century_of(record.era))
        return await self._crud.create(stored)

    async def get(self, work_id: UUID) -> WorkData | None:
        """
        Прочитать работу с изображениями
        """
        return await self._crud.get(work_id)

    async def update(self, work_id: UUID, record: UpdateWork) -> bool:
        """
        Изменить работу и сообщить, существовала ли она
        """
        return await self._crud.update(work_id, with_century(record))

    async def fetch_page(
        self,
        *,
        filters: WorkFilter | None,
        sort: SortSpec[SortField] | None,
        cursor: str | None,
        limit: int,
    ) -> PageSlice[WorkData]:
        """
        Получить страницу работ и курсор продолжения
        """
        return await self._crud.fetch_page(filters=filters, sort=sort, cursor=cursor, limit=limit)

    async def delete_many(self, work_ids: Sequence[UUID]) -> int:
        """
        Удалить работы вместе с файлами изображений; из залов они снимаются сами

        Файлы стираются после подтверждения транзакции: при сбое между шагами
        может остаться файл без метаданных, но не метаданные без файла.
        """
        async with self._stores() as stores:
            image_ids = await stores.works.image_ids(work_ids)
            deleted = await stores.works.delete_many(work_ids)
        await self._files.delete(str(image_id) for image_id in image_ids)
        return deleted

    async def add_image(
        self, work_id: UUID, chunks: AsyncIterable[bytes], caption: str | None = None
    ) -> UUID:
        """
        Сохранить изображение в конец работы; первое изображение становится обложкой
        """
        image_id = uuid4()

        async def record(stored: StoredFile) -> UUID:
            """
            Записать метаданные; работа блокируется, чтобы два файла не заняли одно место
            """
            async with self._stores() as stores:
                if not await stores.works.locked(work_id):
                    raise WorkNotFoundError(work_id)
                await stores.images.create(
                    ImageSlot(
                        id_=image_id,
                        work_id=work_id,
                        content_type=stored.content_type,
                        size=stored.size,
                        position=await stores.images.next_position(work_id),
                        caption=caption,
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

    async def update_image(self, image_id: UUID, record: UpdateImage) -> bool:
        """
        Изменить подпись или место изображения; место 0 делает его обложкой
        """
        async with self._stores() as stores:
            return await stores.images.update(image_id, record) is not None

    async def delete_image(self, image_id: UUID) -> bool:
        """
        Удалить изображение и его файл
        """
        async with self._stores() as stores:
            if not await stores.images.delete_many([image_id]):
                return False
        await self._files.delete([str(image_id)])
        return True

    async def image_content(self, image_id: UUID) -> ImageContent | None:
        """
        Найти файл изображения и его тип
        """
        async with self._stores() as stores:
            image = await stores.images.get(image_id)
        if image is None:
            return None
        path = self._files.path(str(image.id_))
        if not path.is_file():
            return None
        return ImageContent(path=path, content_type=image.content_type)

    async def overview(self) -> Overview:
        """
        Коллекция в разрезах для навигации: авторы, виды, теги, века и места
        """
        async with self._stores() as stores:
            works = stores.works
            return Overview(
                total=await works.count(),
                authors=groups(await works.authors()),
                kinds=groups(await works.kinds()),
                tags=groups(await works.tags()),
                centuries=groups(await works.centuries()),
                places=groups(await works.places()),
            )

    async def daily(self, day: date) -> WorkData | None:
        """
        Работа дня среди работ с изображениями: весь день одна, назавтра следующая
        """
        async with self._stores() as stores:
            count = await stores.works.pictured_count()
            if not count:
                return None
            return await stores.works.pictured_at(daily_offset(day, count))

    async def random(self, exclude: UUID | None = None) -> WorkData | None:
        """
        Случайная работа с изображением, отличная от уже показанной, если есть другие
        """
        async with self._stores() as stores:
            return await stores.works.random_pictured(exclude)


class HallService[Session]:
    """
    Залы-подборки и развеска работ в них
    """

    def __init__(
        self, engine: Transactions[Session], stores_factory: Callable[[Session], MuseumStores]
    ) -> None:
        """
        Сохранить движок и фабрику репозиториев
        """
        self._stores = UnitOfWork(engine, stores_factory)

    async def summaries(self) -> list[HallSummaryData]:
        """
        Залы по порядку с числом работ и обложкой
        """
        async with self._stores() as stores:
            rows = await stores.halls.summaries()
        return [HallSummaryData(hall, works, cover) for hall, works, cover in rows]

    async def create(self, record: CreateHall) -> UUID:
        """
        Создать зал последним в списке
        """
        async with self._stores() as stores:
            position = await stores.halls.next_position()
            hall = await stores.halls.create(StoredHall(**record.model_dump(), position=position))
            return hall.id_

    async def read(self, hall_id: UUID) -> HallExhibition | None:
        """
        Прочитать зал с работами по порядку развески
        """
        async with self._stores() as stores:
            rows = await stores.halls.summaries(hall_id)
            if not rows:
                return None
            ((hall, works, cover),) = rows
            exhibits = await stores.exhibits.exhibits(hall_id)
        return HallExhibition(HallSummaryData(hall, works, cover), exhibits)

    async def update(self, hall_id: UUID, record: UpdateHall) -> bool:
        """
        Изменить название, описание, обложку или место зала
        """
        async with self._stores() as stores:
            return await stores.halls.update(hall_id, record) is not None

    async def delete(self, hall_id: UUID) -> bool:
        """
        Удалить зал; сами работы остаются в коллекции
        """
        async with self._stores() as stores:
            return await stores.halls.delete_many([hall_id]) > 0

    async def hang(self, hall_id: UUID, record: HangWork) -> bool:
        """
        Повесить работу в конец зала; повтор ничего не меняет и сообщает, что она уже там
        """
        async with self._stores() as stores:
            if not await stores.halls.locked(hall_id):
                raise HallNotFoundError(hall_id)
            if await stores.works.get(record.work_id) is None:
                raise WorkNotFoundError(record.work_id)
            return await stores.exhibits.hang(hall_id, record.work_id, record.caption)

    async def update_exhibit(self, hall_id: UUID, work_id: UUID, record: UpdateHangedWork) -> bool:
        """
        Изменить подпись или место работы в зале и сообщить, висит ли она там
        """
        async with self._stores() as stores:
            if not await stores.halls.locked(hall_id):
                return False
            return await stores.exhibits.update(hall_id, work_id, record)

    async def remove(self, hall_id: UUID, work_id: UUID) -> bool:
        """
        Снять работу из зала и сообщить, висела ли она там
        """
        async with self._stores() as stores:
            return await stores.exhibits.remove(hall_id, work_id)
