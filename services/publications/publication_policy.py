"""
Правила изменения и планирования публикаций
"""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Final, Protocol

from services.publications.enums import PublicationStatus

# Telegram принимает отложенные сообщения не дальше чем на год вперёд
MAX_SCHEDULE_AHEAD: Final = timedelta(days=365)
# Запас, чтобы время не оказалось в прошлом к моменту отправки запроса
MIN_SCHEDULE_LEAD: Final = timedelta(minutes=1)
# Иллюстрации уходят отдельным сообщением после текста
ILLUSTRATIONS_DELAY: Final = timedelta(minutes=1)
# Ограничение Telegram на число файлов в одном альбоме
MAX_ILLUSTRATIONS: Final = 10

EDITABLE: Final = frozenset({PublicationStatus.DRAFT, PublicationStatus.FAILED})
SCHEDULABLE: Final = frozenset({PublicationStatus.DRAFT, PublicationStatus.FAILED})
CANCELLABLE: Final = frozenset(
    {PublicationStatus.SCHEDULING, PublicationStatus.SCHEDULED, PublicationStatus.FAILED}
)


class PublicationConflictError(Exception):
    """
    Операция недопустима в текущем состоянии публикации
    """


class ScheduleTimeError(ValueError):
    """
    Время публикации не подходит для отложенной отправки
    """


class PublicationState(Protocol):
    """
    Поля публикации, от которых зависят правила
    """

    status: PublicationStatus
    channel_id: int | None
    publish_at: datetime | None
    text_message_id: int | None
    media_message_ids: Sequence[int]


@dataclass(frozen=True, slots=True)
class SchedulePlan:
    """
    Какие сообщения ещё нужно запланировать и на какое время
    """

    channel_id: int
    publish_at: datetime
    send_text: bool
    send_illustrations: bool

    @property
    def illustrations_at(self) -> datetime:
        """
        Время альбома иллюстраций после текста
        """
        return self.publish_at + ILLUSTRATIONS_DELAY


def ensure_text_editable(publication: PublicationState) -> None:
    """
    Разрешить правку текста, пока он не отправлен в отложенные Telegram
    """
    if publication.status not in EDITABLE or publication.text_message_id is not None:
        raise PublicationConflictError("Текст уже запланирован; сначала отмени публикацию")


def ensure_illustrations_editable(publication: PublicationState, count: int = 0) -> None:
    """
    Разрешить менять иллюстрации, пока альбом не запланирован и не превышен лимит
    """
    if publication.status not in EDITABLE or publication.media_message_ids:
        raise PublicationConflictError("Иллюстрации уже запланированы; сначала отмени публикацию")
    if count > MAX_ILLUSTRATIONS:
        raise PublicationConflictError(f"В альбоме Telegram не больше {MAX_ILLUSTRATIONS} файлов")


def is_deletable(publication: PublicationState) -> bool:
    """
    Сообщить, можно ли удалить публикацию без оставленных в Telegram сообщений
    """
    return publication.status in EDITABLE and not (
        publication.text_message_id or publication.media_message_ids
    )


def check_schedule_time(publish_at: datetime, now: datetime) -> None:
    """
    Проверить, что время в будущем и не дальше срока, который принимает Telegram
    """
    if publish_at < now + MIN_SCHEDULE_LEAD:
        raise ScheduleTimeError("Время публикации должно быть хотя бы на минуту позже текущего")
    if publish_at > now + MAX_SCHEDULE_AHEAD:
        raise ScheduleTimeError("Telegram принимает отложенные сообщения не дальше чем на год")


def plan_schedule(
    publication: PublicationState,
    channel_id: int,
    publish_at: datetime,
    has_illustrations: bool,
    now: datetime,
) -> SchedulePlan:
    """
    Определить недостающие сообщения; повтор после частичной ошибки не дублирует текст
    """
    if publication.status not in SCHEDULABLE:
        raise PublicationConflictError("Публикация уже запланирована или планируется")
    partial = publication.text_message_id is not None or bool(publication.media_message_ids)
    if partial and (publication.channel_id, publication.publish_at) != (channel_id, publish_at):
        raise PublicationConflictError(
            "Часть сообщений уже запланирована на другой канал или время; сначала отмени"
        )
    if not partial:
        check_schedule_time(publish_at, now)
    return SchedulePlan(
        channel_id=channel_id,
        publish_at=publish_at,
        send_text=publication.text_message_id is None,
        send_illustrations=has_illustrations and not publication.media_message_ids,
    )


def ensure_cancellable(publication: PublicationState) -> None:
    """
    Разрешить отмену, если в Telegram может быть хотя бы одно отложенное сообщение
    """
    if publication.status not in CANCELLABLE:
        raise PublicationConflictError("Публикация не запланирована")
