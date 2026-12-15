"""
Сценарии подготовки черновиков и иллюстраций публикаций
"""

from collections.abc import AsyncIterable, Callable, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import override
from uuid import UUID, uuid4

from services.common.crud import CrudService
from services.common.db.transactions import Transactions
from services.common.db.unit_of_work import UnitOfWork
from services.common.files import MediaFiles, StoredFile, UploadRules, save_then_record
from services.publications.contracts import (
    PublicationData,
    Publications,
    PublicationStores,
    ReviewData,
)
from services.publications.publication_policy import (
    ensure_illustrations_editable,
    ensure_text_editable,
    is_deletable,
)
from services.publications.schema.publication import (
    CreatePublication,
    IllustrationSlot,
    PublicationFilter,
    UpdateIllustration,
    UpdatePublication,
)


class PublicationNotFoundError(LookupError):
    """
    Публикация не найдена
    """

    def __str__(self) -> str:
        """
        Текст ответа API без внутренних идентификаторов
        """
        return "Публикация не найдена"


@dataclass(frozen=True, slots=True)
class IllustrationContent:
    """
    Файл иллюстрации и его MIME-тип
    """

    path: Path
    content_type: str


class PublicationService[Session](
    CrudService[
        Session,
        PublicationData,
        CreatePublication,
        UpdatePublication,
        PublicationFilter,
        Publications,
    ]
):
    """
    Управление черновиками: текст меняется, пока он не запланирован в Telegram
    """

    def __init__(
        self,
        engine: Transactions[Session],
        stores_factory: Callable[[Session], PublicationStores],
        files: MediaFiles,
        max_illustration_bytes: int,
    ) -> None:
        """
        Сохранить движок, фабрику репозиториев, хранилище и лимит размера файла
        """
        super().__init__(engine, lambda session: stores_factory(session).publications)
        self._stores = UnitOfWork(engine, stores_factory)
        self._files = files
        self._max_illustration_bytes = max_illustration_bytes

    @override
    async def update(self, record_id: UUID, record: UpdatePublication) -> bool:
        """
        Изменить черновик, если текст ещё не отправлен в отложенные Telegram
        """
        async with self._stores() as stores:
            publication = await stores.publications.locked(record_id)
            if publication is None:
                return False
            ensure_text_editable(publication)
            await stores.publications.update(record_id, record)
            return True

    @override
    async def delete_many(self, record_ids: Sequence[UUID]) -> int:
        """
        Удалить публикации без запланированных сообщений вместе с файлами иллюстраций

        Запланированные публикации пропускаются: сначала их нужно отменить,
        иначе сообщения останутся в отложенных Telegram.
        """
        async with self._stores() as stores:
            publications = await stores.publications.locked_many(record_ids)
            deletable = [item.id_ for item in publications if is_deletable(item)]
            illustration_ids = await stores.illustrations.ids_for(deletable)
            deleted = await stores.publications.delete_many(deletable)
        await self._files.delete(str(item) for item in illustration_ids)
        return deleted

    async def add_illustration(self, publication_id: UUID, chunks: AsyncIterable[bytes]) -> UUID:
        """
        Сохранить иллюстрацию в конец альбома публикации
        """
        illustration_id = uuid4()

        async def record(stored: StoredFile) -> None:
            """
            Записать метаданные, если альбом публикации ещё можно менять
            """
            async with self._stores() as stores:
                publication = await stores.publications.locked(publication_id)
                if publication is None:
                    raise PublicationNotFoundError(publication_id)
                count = await stores.illustrations.count(publication_id)
                ensure_illustrations_editable(publication, count + 1)
                await stores.illustrations.create(
                    IllustrationSlot(
                        id_=illustration_id,
                        publication_id=publication_id,
                        content_type=stored.content_type,
                        size=stored.size,
                        position=await stores.illustrations.next_position(publication_id),
                    )
                )

        await save_then_record(
            self._files,
            str(illustration_id),
            chunks,
            UploadRules.images(self._max_illustration_bytes),
            record,
        )
        return illustration_id

    async def move_illustration(self, illustration_id: UUID, record: UpdateIllustration) -> bool:
        """
        Изменить место иллюстрации в альбоме
        """
        async with self._stores() as stores:
            if await self._editable_illustration(stores, illustration_id) is None:
                return False
            return await stores.illustrations.update(illustration_id, record) is not None

    async def delete_illustration(self, illustration_id: UUID) -> bool:
        """
        Удалить иллюстрацию и её файл
        """
        async with self._stores() as stores:
            if await self._editable_illustration(stores, illustration_id) is None:
                return False
            await stores.illustrations.delete_many([illustration_id])
        await self._files.delete([str(illustration_id)])
        return True

    async def _editable_illustration(
        self, stores: PublicationStores, illustration_id: UUID
    ) -> UUID | None:
        """
        Найти иллюстрацию и проверить, что альбом её публикации можно менять
        """
        illustration = await stores.illustrations.get(illustration_id)
        if illustration is None:
            return None
        publication = await stores.publications.locked(illustration.publication_id)
        if publication is None:
            return None
        ensure_illustrations_editable(publication)
        return illustration.id_

    async def illustration_content(self, illustration_id: UUID) -> IllustrationContent | None:
        """
        Найти файл иллюстрации и его тип
        """
        async with self._stores() as stores:
            illustration = await stores.illustrations.get(illustration_id)
        if illustration is None:
            return None
        path = self._files.path(str(illustration.id_))
        if not path.is_file():
            return None
        return IllustrationContent(path=path, content_type=illustration.content_type)

    async def reviews(self, publication_id: UUID) -> list[ReviewData]:
        """
        Вернуть проверки публикации от новых к старым
        """
        async with self._stores() as stores:
            if await stores.publications.get(publication_id) is None:
                raise PublicationNotFoundError(publication_id)
            return await stores.reviews.for_publication(publication_id)
