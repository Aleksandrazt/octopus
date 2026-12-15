"""
Перейти от отложенных сообщений Telegram к заготовкам постов

Статусы планирования заменяются стадиями «заготовка», «в работе» и «выложено».
Появляются цитаты, версии текста, ссылки на пост и запись дневника, источник
заготовки и подписи иллюстраций. Виды проверок сводятся к вычитке и рецензии.

Запланированные и отправляемые посты становятся «в работе», а идентификаторы
сообщений Telegram удаляются. Отложенный пост, уже переданный в Telegram, после
обновления отменяется только в самом Telegram.
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import ARRAY, ENUM

revision = "0002_drafts_without_telegram"
down_revision = "0001_create_publications"
branch_labels = None
depends_on = None

SCHEMA = "publications"

STATUS_UPGRADE = {
    "draft": "draft",
    "failed": "draft",
    "scheduling": "in_progress",
    "scheduled": "in_progress",
}
STATUS_DOWNGRADE = {"draft": "draft", "in_progress": "draft", "published": "draft"}
KIND_UPGRADE = {"spelling": "proofreading", "facts": "reading", "analysis": "reading"}
KIND_DOWNGRADE = {"proofreading": "spelling", "reading": "analysis"}


def existing_enum(name: str) -> ENUM:
    """
    Ссылка на уже созданное перечисление схемы без повторного CREATE TYPE
    """
    return ENUM(name=name, schema=SCHEMA, create_type=False)


def case_mapping(column: str, mapping: dict[str, str]) -> str:
    """
    SQL-выражение, переводящее значения колонки по словарю
    """
    branches = " ".join(f"WHEN '{old}' THEN '{new}'" for old, new in mapping.items())
    return f"CASE {column}::text {branches} END"


def replace_enum(
    table: str,
    column: str,
    name: str,
    values: tuple[str, ...],
    mapping: dict[str, str],
    *,
    has_default: bool = False,
) -> None:
    """
    Заменить перечисление колонки новым набором значений с переводом старых

    Значение по умолчанию становится первым значением нового набора.
    """
    qualified = f"{SCHEMA}.{name}"
    if has_default:
        op.execute(f"ALTER TABLE {SCHEMA}.{table} ALTER COLUMN {column} DROP DEFAULT")
    op.execute(f"ALTER TYPE {qualified} RENAME TO {name}_old")
    labels = ", ".join(f"'{value}'" for value in values)
    op.execute(f"CREATE TYPE {qualified} AS ENUM ({labels})")
    op.execute(
        f"ALTER TABLE {SCHEMA}.{table} ALTER COLUMN {column} TYPE {qualified} "
        f"USING ({case_mapping(column, mapping)})::{qualified}"
    )
    op.execute(f"DROP TYPE {qualified}_old")
    if has_default:
        op.execute(
            f"ALTER TABLE {SCHEMA}.{table} ALTER COLUMN {column} "
            f"SET DEFAULT '{values[0]}'::{qualified}"
        )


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
    Перевести таблицы на заготовки, добавить цитаты и версии текста
    """
    replace_enum(
        "publications",
        "status",
        "publication_status",
        ("draft", "in_progress", "published"),
        STATUS_UPGRADE,
        has_default=True,
    )
    for column in ("parse_mode", "channel_id", "publish_at", "text_message_id"):
        op.drop_column("publications", column, schema=SCHEMA)
    op.drop_column("publications", "media_message_ids", schema=SCHEMA)
    op.drop_column("publications", "error", schema=SCHEMA)
    op.execute(f"DROP TYPE {SCHEMA}.parse_mode")
    op.alter_column("publications", "text", server_default="", schema=SCHEMA)
    op.add_column("publications", sa.Column("post_url", sa.String(2048)), schema=SCHEMA)
    op.add_column(
        "publications", sa.Column("published_at", sa.DateTime(timezone=True)), schema=SCHEMA
    )
    op.add_column("publications", sa.Column("diary_entry_id", sa.Uuid()), schema=SCHEMA)
    op.add_column("publications", sa.Column("source_key", sa.String(100)), schema=SCHEMA)
    op.create_unique_constraint(
        "uq_publications_source_key", "publications", ["source_key"], schema=SCHEMA
    )

    op.add_column("illustrations", sa.Column("caption", sa.String(2000)), schema=SCHEMA)
    op.add_column("illustrations", sa.Column("source_key", sa.String(100)), schema=SCHEMA)
    op.create_unique_constraint(
        "uq_illustrations_publication_source_key",
        "illustrations",
        ["publication_id", "source_key"],
        schema=SCHEMA,
    )

    replace_enum("reviews", "kind", "review_kind", ("proofreading", "reading"), KIND_UPGRADE)
    op.drop_column("reviews", "mode", schema=SCHEMA)
    op.execute(f"DROP TYPE {SCHEMA}.review_mode")
    op.add_column("reviews", sa.Column("notes", sa.Text()), schema=SCHEMA)

    op.create_table(
        "quotes",
        sa.Column("id", sa.Uuid(), server_default=sa.func.gen_random_uuid(), primary_key=True),
        publication_fk(),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("source", sa.String(300), nullable=True),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("source_key", sa.String(100), nullable=True),
        created_at(),
        sa.CheckConstraint("position >= 0", name="ck_quotes_position_not_negative"),
        sa.UniqueConstraint(
            "publication_id", "source_key", name="uq_quotes_publication_source_key"
        ),
        schema=SCHEMA,
    )
    op.create_index("ix_quotes_publication_id", "quotes", ["publication_id"], schema=SCHEMA)
    op.create_table(
        "text_versions",
        sa.Column("id", sa.Uuid(), server_default=sa.func.gen_random_uuid(), primary_key=True),
        publication_fk(),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column(
            "source",
            ENUM("author", "proofreading", name="version_source", schema=SCHEMA),
            nullable=False,
        ),
        sa.Column("provider", existing_enum("ai_provider"), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.clock_timestamp(),
            nullable=False,
        ),
        schema=SCHEMA,
    )
    op.create_index(
        "ix_text_versions_publication_id", "text_versions", ["publication_id"], schema=SCHEMA
    )


def downgrade() -> None:
    """
    Вернуть таблицы отложенных публикаций; цитаты, версии и ссылки теряются
    """
    op.drop_table("text_versions", schema=SCHEMA)
    op.execute(f"DROP TYPE {SCHEMA}.version_source")
    op.drop_table("quotes", schema=SCHEMA)

    op.drop_column("reviews", "notes", schema=SCHEMA)
    op.execute(f"CREATE TYPE {SCHEMA}.review_mode AS ENUM ('rewrite', 'recommendations')")
    op.add_column(
        "reviews",
        sa.Column(
            "mode",
            existing_enum("review_mode"),
            server_default="recommendations",
            nullable=False,
        ),
        schema=SCHEMA,
    )
    op.alter_column("reviews", "mode", server_default=None, schema=SCHEMA)
    replace_enum(
        "reviews", "kind", "review_kind", ("spelling", "facts", "analysis"), KIND_DOWNGRADE
    )

    op.drop_constraint("uq_illustrations_publication_source_key", "illustrations", schema=SCHEMA)
    op.drop_column("illustrations", "source_key", schema=SCHEMA)
    op.drop_column("illustrations", "caption", schema=SCHEMA)

    op.drop_constraint("uq_publications_source_key", "publications", schema=SCHEMA)
    for column in ("source_key", "diary_entry_id", "published_at", "post_url"):
        op.drop_column("publications", column, schema=SCHEMA)
    op.alter_column("publications", "text", server_default=None, schema=SCHEMA)
    op.execute(f"CREATE TYPE {SCHEMA}.parse_mode AS ENUM ('html', 'markdown')")
    op.add_column(
        "publications",
        sa.Column("parse_mode", existing_enum("parse_mode"), server_default="html", nullable=False),
        schema=SCHEMA,
    )
    op.add_column("publications", sa.Column("channel_id", sa.BigInteger()), schema=SCHEMA)
    op.add_column(
        "publications", sa.Column("publish_at", sa.DateTime(timezone=True)), schema=SCHEMA
    )
    op.add_column("publications", sa.Column("text_message_id", sa.BigInteger()), schema=SCHEMA)
    op.add_column(
        "publications",
        sa.Column(
            "media_message_ids",
            ARRAY(sa.BigInteger()),
            server_default=sa.text("'{}'"),
            nullable=False,
        ),
        schema=SCHEMA,
    )
    op.add_column("publications", sa.Column("error", sa.Text()), schema=SCHEMA)
    replace_enum(
        "publications",
        "status",
        "publication_status",
        ("draft", "scheduling", "scheduled", "failed"),
        STATUS_DOWNGRADE,
        has_default=True,
    )
