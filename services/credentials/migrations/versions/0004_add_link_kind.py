"""
Добавить вид ссылки: запись с названием и адресом без секретного значения
"""

from alembic import op

revision = "0004_add_link_kind"
down_revision = "0003_add_kinds_and_fields"
branch_labels = None
depends_on = None

SCHEMA = "credentials"


def upgrade() -> None:
    """
    Расширить перечисление видов записей
    """
    op.execute(f"ALTER TYPE {SCHEMA}.secret_kind ADD VALUE IF NOT EXISTS 'link'")


def downgrade() -> None:
    """
    Ничего не менять: значения перечисления PostgreSQL удалить не умеет

    Код до этой миграции вид link не знает, поэтому перед откатом такие записи нужно
    удалить или перевести, например в note.
    """
