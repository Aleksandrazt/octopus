"""
Настройки запуска миграций Development
"""

from logging.config import fileConfig

from alembic import context
from sqlalchemy import create_engine, pool

from services.development.db.engine import database_url
from services.development.models.project import Base

config = context.config

if config.config_file_name is not None:
    fileConfig(config.config_file_name)

target_metadata = Base.metadata
version_table_schema = "development"


def run_migrations_offline() -> None:
    """
    Сгенерировать SQL миграций без подключения к PostgreSQL
    """
    context.configure(
        url=database_url(),
        target_metadata=target_metadata,
        version_table_schema=version_table_schema,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
    )

    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    """
    Выполнить миграции в PostgreSQL
    """
    engine = create_engine(database_url(), poolclass=pool.NullPool)

    try:
        with engine.connect() as connection:
            # Alembic represents the connection's default schema as None.
            default_schema = connection.dialect.default_schema_name

            def include_name(name: str | None, type_: str, parent_names: dict[str, str]) -> bool:
                """
                Ограничить автогенерацию миграций таблицами схемы Development
                """
                if type_ == "schema":
                    return (name or default_schema) == version_table_schema
                return type_ != "table" or name != "alembic_version"

            context.configure(
                connection=connection,
                target_metadata=target_metadata,
                version_table_schema=version_table_schema,
                include_schemas=True,
                include_name=include_name,
            )

            with context.begin_transaction():
                context.run_migrations()
    finally:
        engine.dispose()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
