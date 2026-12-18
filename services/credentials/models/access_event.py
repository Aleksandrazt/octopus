"""
Описание таблицы журнала выдачи открытых значений
"""

from datetime import datetime
from typing import Final
from uuid import UUID

from sqlalchemy import BigInteger, DateTime, Identity, Index, Integer, String, Uuid, func
from sqlalchemy.orm import Mapped, mapped_column

from services.credentials.models.secret import SCHEMA, Base

# Длина имени сервиса совпадает с allowed_services записей
CALLER_LENGTH: Final = 50
ACTION_LENGTH: Final = 32


class AccessEvent(Base):
    """
    Событие выдачи или отказа в выдаче значения записи или набора env

    Значения не хранятся: только вид обращения, итог, кто обратился и к какой записи.
    Ссылки на записи без внешнего ключа, чтобы история пережила удаление записи.
    """

    __tablename__ = "access_events"
    __table_args__ = (
        Index("ix_credentials_access_events_occurred_at", "occurred_at"),
        {"schema": SCHEMA},
    )

    id_: Mapped[int] = mapped_column("id", BigInteger, Identity(), primary_key=True)
    occurred_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    action: Mapped[str] = mapped_column(String(ACTION_LENGTH))
    outcome: Mapped[str] = mapped_column(String(ACTION_LENGTH))
    caller: Mapped[str] = mapped_column(String(CALLER_LENGTH))
    record_id: Mapped[UUID | None] = mapped_column(Uuid)
    record_key: Mapped[str | None] = mapped_column(String(200))
    # Число записей в выгрузке; у обращений к одной записи пусто
    items: Mapped[int | None] = mapped_column(Integer)
