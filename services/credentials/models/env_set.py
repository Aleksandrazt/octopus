"""
Описание таблицы наборов переменных окружения проектов
"""

from datetime import datetime
from uuid import UUID

from sqlalchemy import (
    ARRAY,
    CheckConstraint,
    DateTime,
    Index,
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
    Uuid,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from services.credentials.models.secret import SCHEMA, Base


class EnvSet(Base):
    """
    Набор переменных окружения проекта Development с зашифрованным содержимым файла

    Содержимое зашифровано AES-256-GCM тем же мастер-ключом, что и записи; UUID набора
    входит в аутентифицируемые данные. Открыто хранятся только имена переменных.
    """

    __tablename__ = "env_sets"
    __table_args__ = (
        CheckConstraint("length(trim(name)) > 0", name="ck_env_sets_name_not_blank"),
        CheckConstraint("length(trim(target)) > 0", name="ck_env_sets_target_not_blank"),
        UniqueConstraint("project_id", "name", name="uq_env_sets_project_name"),
        Index("ix_credentials_env_sets_project_id", "project_id"),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = mapped_column("id", Uuid, primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    project_id: Mapped[UUID] = mapped_column(Uuid)
    target: Mapped[str] = mapped_column(String(256))
    keys: Mapped[list[str]] = mapped_column(ARRAY(Text), server_default=text("'{}'"))
    key_id: Mapped[str] = mapped_column(String(50))
    nonce: Mapped[bytes] = mapped_column(LargeBinary)
    ciphertext: Mapped[bytes] = mapped_column(LargeBinary)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
