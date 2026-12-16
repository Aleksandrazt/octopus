"""
Создать таблицы публикаций, иллюстраций и AI-проверок
"""

from enum import StrEnum

import sqlalchemy as sa
from alembic import op

from services.common.db.types import pg_enum

revision = "0001_create_publications"
down_revision = None
branch_labels = None
depends_on = None

SCHEMA = "publications"
ENUM_NAMES = ("parse_mode", "publication_status", "ai_provider", "review_kind", "review_mode")


# Значения перечислений зафиксированы на момент миграции: следующие миграции их меняют
class ParseMode(StrEnum):
    """
    Разметка текста публикации в Telegram
    """

    HTML = "html"
    MARKDOWN = "markdown"


class PublicationStatus(StrEnum):
    """
    Состояние публикации относительно отложенных сообщений Telegram
    """

    DRAFT = "draft"
    SCHEDULING = "scheduling"
    SCHEDULED = "scheduled"
    FAILED = "failed"


class AIProvider(StrEnum):
    """
    AI-провайдер проверки
    """

    CLAUDE = "claude"
    OPENAI = "openai"
    DEEPSEEK = "deepseek"


class ReviewKind(StrEnum):
    """
    Вид AI-проверки текста
    """

    SPELLING = "spelling"
    FACTS = "facts"
    ANALYSIS = "analysis"


class ReviewMode(StrEnum):
    """
    Форма результата проверки
    """

    REWRITE = "rewrite"
    RECOMMENDATIONS = "recommendations"


def timestamps() -> list[sa.Column]:
    """
    Колонки времени создания и изменения
    """
    return [
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    ]


def created_at() -> sa.Column:
    """
    Колонка времени создания
    """
    return sa.Column(
        "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
    )


def publication_fk() -> sa.Column:
    """
    Ссылка на публикацию с каскадным удалением
    """
    return sa.Column(
        "publication_id",
        sa.Uuid(),
        sa.ForeignKey(f"{SCHEMA}.publications.id", ondelete="CASCADE"),
        nullable=False,
    )


def upgrade() -> None:
    """
    Создать перечисления и таблицы Publications
    """
    op.create_table(
        "publications",
        sa.Column("id", sa.Uuid(), server_default=sa.func.gen_random_uuid(), primary_key=True),
        sa.Column("title", sa.String(200), nullable=True),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column(
            "parse_mode",
            pg_enum(ParseMode, "parse_mode", SCHEMA),
            server_default="html",
            nullable=False,
        ),
        sa.Column(
            "status",
            pg_enum(PublicationStatus, "publication_status", SCHEMA),
            server_default="draft",
            nullable=False,
        ),
        sa.Column("channel_id", sa.BigInteger(), nullable=True),
        sa.Column("publish_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("text_message_id", sa.BigInteger(), nullable=True),
        sa.Column(
            "media_message_ids",
            sa.ARRAY(sa.BigInteger()),
            server_default=sa.text("'{}'"),
            nullable=False,
        ),
        sa.Column("error", sa.Text(), nullable=True),
        *timestamps(),
        schema=SCHEMA,
    )
    op.create_index("ix_publications_status", "publications", ["status"], schema=SCHEMA)
    op.create_table(
        "illustrations",
        sa.Column("id", sa.Uuid(), primary_key=True),
        publication_fk(),
        sa.Column("content_type", sa.String(50), nullable=False),
        sa.Column("size", sa.Integer(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        created_at(),
        sa.CheckConstraint("size > 0", name="ck_illustrations_size_positive"),
        sa.CheckConstraint("position >= 0", name="ck_illustrations_position_not_negative"),
        schema=SCHEMA,
    )
    op.create_index(
        "ix_illustrations_publication_id", "illustrations", ["publication_id"], schema=SCHEMA
    )
    op.create_table(
        "reviews",
        sa.Column("id", sa.Uuid(), server_default=sa.func.gen_random_uuid(), primary_key=True),
        publication_fk(),
        sa.Column("provider", pg_enum(AIProvider, "ai_provider", SCHEMA), nullable=False),
        sa.Column("kind", pg_enum(ReviewKind, "review_kind", SCHEMA), nullable=False),
        sa.Column("mode", pg_enum(ReviewMode, "review_mode", SCHEMA), nullable=False),
        sa.Column("source_text", sa.Text(), nullable=False),
        sa.Column("result", sa.Text(), nullable=False),
        created_at(),
        schema=SCHEMA,
    )
    op.create_index("ix_reviews_publication_id", "reviews", ["publication_id"], schema=SCHEMA)


def downgrade() -> None:
    """
    Удалить таблицы и перечисления; файлы иллюстраций остаются в хранилище
    """
    for table in ("reviews", "illustrations", "publications"):
        op.drop_table(table, schema=SCHEMA)
    for name in ENUM_NAMES:
        op.execute(f"DROP TYPE {SCHEMA}.{name}")
