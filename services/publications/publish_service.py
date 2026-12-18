"""
Отметка «выложено» и запись о посте в дневнике
"""

import logging
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, date, datetime, time
from typing import Final
from uuid import UUID

from services.common.db.transactions import Transactions
from services.common.db.unit_of_work import UnitOfWork
from services.common.diary.client import DiaryUnavailableError
from services.common.diary.delivery import DiaryNote, NoteImage, diary_title
from services.common.post_html import html_to_text
from services.publications.contracts import DiaryNotes, PublicationData, PublicationStores
from services.publications.enums import PublicationStatus
from services.publications.publication_policy import ensure_published
from services.publications.schema.publication import PublishedState, PublishPublication
from services.publications.service import locked_publication

logger = logging.getLogger(__name__)

DEFAULT_TITLE: Final = "Пост"
# Дата без времени хранится полуднем UTC, чтобы в любом поясе России оставаться той же датой
PUBLISHED_TIME: Final = time(12, tzinfo=UTC)


class DiaryDisabledError(LookupError):
    """
    Дневник не подключён к публикациям
    """

    def __str__(self) -> str:
        """
        Текст ответа API
        """
        return "Дневник не подключён к публикациям"


@dataclass(frozen=True, slots=True)
class PublishOutcome:
    """
    Итог отметки «выложено»: запись дневника или причина, по которой её нет
    """

    diary_entry_id: UUID | None = None
    diary_error: str | None = None


def published_at(published_on: date | None, now: datetime) -> datetime:
    """
    Время публикации: указанная дата или текущий момент
    """
    return datetime.combine(published_on, PUBLISHED_TIME) if published_on else now


def post_note(publication: PublicationData, entry_date: date) -> DiaryNote:
    """
    Запись дневника о посте: заголовок, текст без разметки, ссылка и иллюстрации
    """
    text = html_to_text(publication.text)
    title = publication.title or next(iter(text.splitlines()), "") or DEFAULT_TITLE
    paragraphs = [text, f"Пост: {publication.post_url}" if publication.post_url else ""]
    return DiaryNote(
        entry_date=entry_date,
        title=diary_title(title),
        text="\n\n".join(paragraph for paragraph in paragraphs if paragraph),
        images=[
            NoteImage(item.id_, item.content_type, item.caption)
            for item in publication.illustrations
        ],
    )


class PublishService[Session]:
    """
    Отмечает публикацию выложенной и пишет о ней в дневник, если он подключён

    Отметка сохраняется до обращения к дневнику: недоступный дневник не отменяет
    публикацию, запись можно добавить позже повторным вызовом.
    """

    def __init__(
        self,
        engine: Transactions[Session],
        stores_factory: Callable[[Session], PublicationStores],
        delivery: DiaryNotes | None,
        now: Callable[[], datetime] = lambda: datetime.now(UTC),
    ) -> None:
        """
        Сохранить движок, фабрику репозиториев, доставку в дневник и часы
        """
        self._stores = UnitOfWork(engine, stores_factory)
        self._delivery = delivery
        self._now = now

    @property
    def diary_connected(self) -> bool:
        """
        Подключён ли дневник
        """
        return self._delivery is not None

    async def publish(self, publication_id: UUID, request: PublishPublication) -> PublishOutcome:
        """
        Отметить публикацию выложенной и попытаться записать её в дневник
        """
        async with self._stores() as stores:
            publication = await locked_publication(stores, publication_id)
            await stores.publications.set_published(
                publication_id,
                PublishedState(
                    status=PublicationStatus.PUBLISHED,
                    post_url=str(request.post_url) if request.post_url else publication.post_url,
                    published_at=self._published_at(publication, request.published_on),
                ),
            )
        if self._delivery is None:
            return PublishOutcome()
        try:
            entry_id = await self.write_diary(publication_id)
        except DiaryUnavailableError as error:
            logger.warning("Запись о публикации %s не попала в дневник: %s", publication_id, error)
            return PublishOutcome(diary_error=str(error))
        return PublishOutcome(diary_entry_id=entry_id)

    async def write_diary(self, publication_id: UUID) -> UUID:
        """
        Создать или дополнить запись дневника о выложенной публикации

        Публикация заблокирована на всё время доставки: повторный или параллельный
        вызов дождётся первого и дополнит его запись, а не создаст вторую.
        Ссылка на созданную запись сохраняется, даже если дневник отказал
        на прикреплении картинок, поэтому повтор не продублирует запись.
        """
        delivery = self._delivery
        if delivery is None:
            raise DiaryDisabledError
        async with self._stores() as stores:
            publication = await locked_publication(stores, publication_id)
            ensure_published(publication)
            moment = publication.published_at or self._now()

            async def remember(entry_id: UUID | None) -> None:
                """
                Запомнить запись дневника в той же транзакции, что держит блокировку
                """
                await stores.publications.set_diary_entry(publication_id, entry_id)

            # Дата записи — в поясе сервиса, как у «сегодня» в других записях дневника
            entry_date = moment.astimezone().date()
            try:
                return await delivery.deliver(
                    post_note(publication, entry_date), publication.diary_entry_id, remember
                )
            except DiaryUnavailableError as error:
                # Выход без исключения фиксирует уже запомненную ссылку на запись
                failure = error
        raise failure

    def _published_at(self, publication: PublicationData, published_on: date | None) -> datetime:
        """
        Момент публикации: заданный день, прежний момент при повторной отметке или сейчас
        """
        if published_on is None and publication.published_at is not None:
            return publication.published_at
        return published_at(published_on, self._now())

    async def forget_deleted(self) -> int:
        """
        Убрать ссылки на записи, удалённые в дневнике, и вернуть их число
        """
        if self._delivery is None:
            raise DiaryDisabledError
        async with self._stores() as stores:
            linked = await stores.publications.diary_entries()
        gone = await self._delivery.gone(linked)
        if not gone:
            return 0
        async with self._stores() as stores:
            return await stores.publications.forget_diary_entries(gone)
