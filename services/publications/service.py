"""
Сценарии заготовок публикаций: текст, иллюстрации, цитаты и версии текста
"""

from collections.abc import AsyncIterable, Callable, Mapping, Sequence
from dataclasses import dataclass
from typing import override
from uuid import UUID, uuid4

from sqlalchemy.exc import IntegrityError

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
from services.publications.contracts import (
    PublicationData,
    Publications,
    PublicationStores,
    VersionData,
)
from services.publications.enums import VersionSource
from services.publications.publication_policy import needs_snapshot
from services.publications.schema.publication import (
    PLAN_POINTS_LIMIT,
    CreatePublication,
    CreateQuote,
    IllustrationSlot,
    PlanPoint,
    PublicationFilter,
    QuoteSlot,
    StoredVersion,
    UpdateIllustration,
    UpdatePublication,
    UpdateQuote,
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


class PlanFullError(ValueError):
    """
    В плане публикации уже предельное число пунктов
    """

    def __str__(self) -> str:
        """
        Текст ответа API
        """
        return f"В плане уже {PLAN_POINTS_LIMIT} пунктов"


@dataclass(frozen=True, slots=True)
class NewIllustration:
    """
    Необязательные подпись и источник загружаемой иллюстрации
    """

    caption: str | None = None
    source_key: str | None = None


async def snapshot_text(stores: PublicationStores, publication: PublicationData) -> UUID | None:
    """
    Сохранить текущий текст авторской версией, если он отличается от последней версии

    Вернуть версию с текущим текстом; для пустого текста версии нет.
    """
    if not publication.text.strip():
        return None
    latest = await stores.versions.latest(publication.id_)
    if not needs_snapshot(publication.text, latest):
        return latest.id_ if latest is not None else None
    version = await stores.versions.create(
        StoredVersion(
            publication_id=publication.id_, text=publication.text, source=VersionSource.AUTHOR
        )
    )
    return version.id_


async def locked_publication(stores: PublicationStores, publication_id: UUID) -> PublicationData:
    """
    Прочитать и заблокировать публикацию или сообщить, что её нет
    """
    publication = await stores.publications.locked(publication_id)
    if publication is None:
        raise PublicationNotFoundError(publication_id)
    return publication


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
    Управление заготовками публикаций и их иллюстрациями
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
    async def create(self, record: CreatePublication) -> UUID:
        """
        Создать заготовку; для известного источника вернуть уже созданную

        Если та же заготовка создаётся параллельно, уникальный источник отклонит
        вторую вставку, и вернётся запись первой.
        """
        if record.source_key is None:
            return await super().create(record)
        try:
            async with self._stores() as stores:
                existing = await stores.publications.by_source(record.source_key)
                if existing is not None:
                    return existing.id_
                return (await stores.publications.create(record)).id_
        except IntegrityError:
            async with self._stores() as stores:
                existing = await stores.publications.by_source(record.source_key)
            if existing is None:
                raise
            return existing.id_

    @override
    async def delete_many(self, record_ids: Sequence[UUID]) -> int:
        """
        Удалить публикации вместе с файлами иллюстраций
        """
        async with self._stores() as stores:
            illustration_ids = await stores.illustrations.ids_for(record_ids)
            deleted = await stores.publications.delete_many(record_ids)
        await self._files.delete(str(item) for item in illustration_ids)
        return deleted

    async def existing(self, publication_ids: Sequence[UUID]) -> list[UUID]:
        """
        Вернуть те из публикаций, которые ещё есть
        """
        async with self._stores() as stores:
            return await stores.publications.existing(publication_ids)

    async def tags(self) -> list[tuple[str, int]]:
        """
        Вернуть теги публикаций с числом публикаций, частые первыми
        """
        async with self._stores() as stores:
            return await stores.publications.tags()

    async def source_types(self) -> list[tuple[str, int]]:
        """
        Вернуть типы источников с числом публикаций, частые первыми
        """
        async with self._stores() as stores:
            return await stores.publications.source_types()

    async def set_source_types(self, types: Mapping[UUID, str]) -> int:
        """
        Записать типы источников публикаций и вернуть число изменённых
        """
        async with self._stores() as stores:
            return await stores.publications.set_source_types(types)

    async def add_illustration(
        self,
        publication_id: UUID,
        chunks: AsyncIterable[bytes],
        details: NewIllustration | None = None,
    ) -> UUID:
        """
        Сохранить иллюстрацию в конец альбома; повтор с тем же источником её не дублирует
        """
        details = details or NewIllustration()
        if details.source_key is not None:
            async with self._stores() as stores:
                existing = await stores.illustrations.by_source(publication_id, details.source_key)
            if existing is not None:
                return existing.id_
        illustration_id = uuid4()

        async def record(stored: StoredFile) -> UUID:
            """
            Записать метаданные и вернуть UUID иллюстрации

            Публикация заблокирована, поэтому параллельный перенос того же кадра
            увидит уже записанный и вернёт его вместо второй копии.
            """
            async with self._stores() as stores:
                await locked_publication(stores, publication_id)
                if details.source_key is not None and (
                    existing := await stores.illustrations.by_source(
                        publication_id, details.source_key
                    )
                ):
                    return existing.id_
                await stores.illustrations.create(
                    IllustrationSlot(
                        id_=illustration_id,
                        publication_id=publication_id,
                        content_type=stored.content_type,
                        size=stored.size,
                        position=await stores.illustrations.next_position(publication_id),
                        caption=details.caption,
                        source_key=details.source_key,
                    )
                )
                return illustration_id

        recorded = await save_then_record(
            self._files,
            str(illustration_id),
            chunks,
            UploadRules.images(self._max_illustration_bytes),
            record,
        )
        if recorded != illustration_id:
            await self._files.delete([str(illustration_id)])
        return recorded

    async def update_illustration(self, illustration_id: UUID, record: UpdateIllustration) -> bool:
        """
        Изменить место или подпись иллюстрации
        """
        async with self._stores() as stores:
            return await stores.illustrations.update(illustration_id, record) is not None

    async def delete_illustration(self, illustration_id: UUID) -> bool:
        """
        Удалить иллюстрацию и её файл
        """
        async with self._stores() as stores:
            if not await stores.illustrations.delete_many([illustration_id]):
                return False
        await self._files.delete([str(illustration_id)])
        return True

    async def illustration_content(self, illustration_id: UUID) -> StoredContent | None:
        """
        Найти файл иллюстрации и его тип; без файла на диске иллюстрации нет
        """
        async with self._stores() as stores:
            illustration = await stores.illustrations.get(illustration_id)
        if illustration is None:
            return None
        return await self._files.content(str(illustration.id_), illustration.content_type)

    async def add_quote(self, publication_id: UUID, record: CreateQuote) -> UUID:
        """
        Добавить цитату в конец списка публикации; повтор с тем же источником её не дублирует
        """
        async with self._stores() as stores:
            await locked_publication(stores, publication_id)
            if record.source_key is not None and (
                existing := await stores.quotes.by_source(publication_id, record.source_key)
            ):
                return existing.id_
            quote = await stores.quotes.create(
                QuoteSlot(
                    **record.model_dump(),
                    publication_id=publication_id,
                    position=await stores.quotes.next_position(publication_id),
                )
            )
            return quote.id_

    async def add_plan_point(self, publication_id: UUID, point: PlanPoint) -> int:
        """
        Дописать пункт в конец плана и вернуть его номер с нуля

        Публикация блокируется до записи: пункт из бота и правка плана в Web UI
        не затирают друг друга.
        """
        async with self._stores() as stores:
            publication = await locked_publication(stores, publication_id)
            plan = [PlanPoint.model_validate(stored) for stored in publication.plan]
            if len(plan) >= PLAN_POINTS_LIMIT:
                raise PlanFullError
            await stores.publications.update(publication_id, UpdatePublication(plan=[*plan, point]))
            return len(plan)

    async def update_quote(self, quote_id: UUID, record: UpdateQuote) -> bool:
        """
        Изменить текст, источник или место цитаты
        """
        async with self._stores() as stores:
            return await stores.quotes.update(quote_id, record) is not None

    async def delete_quote(self, quote_id: UUID) -> bool:
        """
        Удалить цитату
        """
        async with self._stores() as stores:
            return bool(await stores.quotes.delete_many([quote_id]))

    async def versions(self, publication_id: UUID) -> list[VersionData]:
        """
        Вернуть версии текста от новых к старым
        """
        async with self._stores() as stores:
            if await stores.publications.get(publication_id) is None:
                raise PublicationNotFoundError(publication_id)
            return await stores.versions.for_publication(publication_id)

    async def save_version(self, publication_id: UUID) -> UUID | None:
        """
        Сохранить текущий текст версией; пустой текст версией не становится
        """
        async with self._stores() as stores:
            return await snapshot_text(stores, await locked_publication(stores, publication_id))

    async def restore_version(self, version_id: UUID) -> bool:
        """
        Вернуть текст версии, сохранив текущий текст, чтобы откат можно было отменить
        """
        async with self._stores() as stores:
            version = await stores.versions.get(version_id)
            if version is None:
                return False
            publication = await locked_publication(stores, version.publication_id)
            await snapshot_text(stores, publication)
            await stores.publications.set_text(publication.id_, version.text)
            return True
