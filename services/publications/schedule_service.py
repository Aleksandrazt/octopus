"""
Сценарий отложенной публикации в Telegram
"""

import logging
from collections.abc import Callable
from datetime import UTC, datetime
from uuid import UUID

from services.common.db.transactions import Transactions
from services.common.db.unit_of_work import UnitOfWork
from services.common.errors import IntegrationError
from services.common.files import ImageFiles
from services.publications.contracts import PublicationData, PublicationStores
from services.publications.enums import PublicationStatus
from services.publications.publication_policy import (
    SchedulePlan,
    ensure_cancellable,
    plan_schedule,
)
from services.publications.schema.publication import SchedulePublication, ScheduleState
from services.publications.service import PublicationNotFoundError
from services.publications.telegram import TelegramChannel, TelegramPublisher

logger = logging.getLogger(__name__)


def utc_now() -> datetime:
    """
    Текущее время с часовым поясом
    """
    return datetime.now(UTC)


class ScheduleService[Session]:
    """
    Ставит текст и альбом в отложенные сообщения канала и отменяет их

    Каждое успешно запланированное сообщение сохраняется отдельной транзакцией,
    поэтому повтор после частичной ошибки планирует только недостающее.
    """

    def __init__(
        self,
        engine: Transactions[Session],
        stores_factory: Callable[[Session], PublicationStores],
        publisher: TelegramPublisher,
        files: ImageFiles,
        now: Callable[[], datetime] = utc_now,
    ) -> None:
        """
        Сохранить движок, фабрику репозиториев, адаптер Telegram и хранилище файлов
        """
        self._stores = UnitOfWork(engine, stores_factory)
        self._publisher = publisher
        self._files = files
        self._now = now

    async def channels(self) -> list[TelegramChannel]:
        """
        Вернуть каналы, доступные для публикации
        """
        return await self._publisher.channels()

    async def schedule(self, publication_id: UUID, request: SchedulePublication) -> None:
        """
        Запланировать недостающие сообщения публикации
        """
        publication, plan = await self._claim(publication_id, request)
        try:
            if plan.send_text:
                text_id = await self._publisher.schedule_text(
                    plan.channel_id, publication.text, publication.parse_mode, plan.publish_at
                )
                await self._save(publication_id, ScheduleState(text_message_id=text_id))
            if plan.send_illustrations:
                files = [self._files.path(str(item.id_)) for item in publication.illustrations]
                media_ids = await self._publisher.schedule_album(
                    plan.channel_id, files, plan.illustrations_at
                )
                await self._save(publication_id, ScheduleState(media_message_ids=media_ids))
        except IntegrationError as exc:
            await self._save(
                publication_id, ScheduleState(status=PublicationStatus.FAILED, error=str(exc))
            )
            raise
        await self._save(publication_id, ScheduleState(status=PublicationStatus.SCHEDULED))

    async def _claim(
        self, publication_id: UUID, request: SchedulePublication
    ) -> tuple[PublicationData, SchedulePlan]:
        """
        Проверить правила и перевести публикацию в планирование, исключив повторный запуск
        """
        async with self._stores() as stores:
            publication = await stores.publications.locked(publication_id)
            if publication is None:
                raise PublicationNotFoundError(publication_id)
            plan = plan_schedule(
                publication,
                request.channel_id,
                request.publish_at,
                bool(publication.illustrations),
                self._now(),
            )
            await stores.publications.set_state(
                publication_id,
                ScheduleState(
                    status=PublicationStatus.SCHEDULING,
                    channel_id=plan.channel_id,
                    publish_at=plan.publish_at,
                    error=None,
                ),
            )
            return publication, plan

    async def cancel(self, publication_id: UUID) -> None:
        """
        Удалить отложенные сообщения и вернуть публикацию в черновик
        """
        async with self._stores() as stores:
            publication = await stores.publications.locked(publication_id)
            if publication is None:
                raise PublicationNotFoundError(publication_id)
            ensure_cancellable(publication)
            message_ids = [
                *([publication.text_message_id] if publication.text_message_id else []),
                *publication.media_message_ids,
            ]
            if message_ids and publication.channel_id is not None:
                await self._publisher.cancel(publication.channel_id, message_ids)
            await stores.publications.set_state(
                publication_id,
                ScheduleState(
                    status=PublicationStatus.DRAFT,
                    publish_at=None,
                    text_message_id=None,
                    media_message_ids=[],
                    error=None,
                ),
            )
        logger.info("Публикация %s возвращена в черновик", publication_id)

    async def _save(self, publication_id: UUID, state: ScheduleState) -> None:
        """
        Записать изменение состояния отдельной транзакцией
        """
        async with self._stores() as stores:
            await stores.publications.set_state(publication_id, state)
