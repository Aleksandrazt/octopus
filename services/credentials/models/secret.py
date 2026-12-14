"""
Описание таблицы зашифрованных записей
"""

from datetime import datetime
from typing import Final
from uuid import UUID

from sqlalchemy import (
    ARRAY,
    CheckConstraint,
    DateTime,
    Index,
    LargeBinary,
    String,
    Text,
    Uuid,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from services.common.db.types import pg_enum
from services.credentials.enums import SecretKind

SCHEMA: Final = "credentials"


class Base(DeclarativeBase):
    """
    Общая декларативная модель таблиц Credentials
    """


class Secret(Base):
    """
    Запись с открытыми метаданными и зашифрованным значением

    Значение зашифровано AES-256-GCM, UUID записи входит в аутентифицируемые данные,
    поэтому шифротекст нельзя перенести в другую запись.
    """

    __tablename__ = "secrets"
    __table_args__ = (
        CheckConstraint("length(trim(name)) > 0", name="ck_secrets_name_not_blank"),
        Index("ix_credentials_secrets_group_name", "group_name"),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = mapped_column("id", Uuid, primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    kind: Mapped[SecretKind] = mapped_column(pg_enum(SecretKind, "secret_kind", SCHEMA))
    key: Mapped[str | None] = mapped_column(String(200), unique=True)
    group: Mapped[str | None] = mapped_column("group_name", String(100))
    source: Mapped[str | None] = mapped_column(Text)
    username: Mapped[str | None] = mapped_column(Text)
    url: Mapped[str | None] = mapped_column(Text)
    notes: Mapped[str | None] = mapped_column(Text)
    # Открытые доп. поля [{"name": ..., "value": ...}]; секрет хранится только в ciphertext
    fields: Mapped[list[dict[str, str]]] = mapped_column(JSONB, server_default=text("'[]'"))
    allowed_services: Mapped[list[str]] = mapped_column(
        ARRAY(String(50)), server_default=text("'{}'")
    )
    key_id: Mapped[str] = mapped_column(String(50))
    nonce: Mapped[bytes] = mapped_column(LargeBinary)
    ciphertext: Mapped[bytes] = mapped_column(LargeBinary)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
