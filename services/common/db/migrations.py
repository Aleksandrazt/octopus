"""
Общий запуск Alembic для отдельной схемы PostgreSQL
"""

from logging.config import fileConfig

from alembic import context
from sqlalchemy import MetaData, create_engine, pool

from services.common.db.config import database_url


def run_migrations(
    schema: str,
    metadata: MetaData,
    *,
    configure_logging: bool = False,
    search_path: str | None = None,
) -> None:
    """
    Настраивает журнал миграций и ограничивает автогенерацию выбранной схемой
    """
    config_file = context.config.config_file_name
    if configure_logging and config_file is not None:
        fileConfig(config_file, disable_existing_loggers=False)

    if context.is_offline_mode():
        context.configure(
            url=database_url(),
            target_metadata=metadata,
            version_table_schema=schema,
            literal_binds=True,
            dialect_opts={"paramstyle": "named"},
        )
        with context.begin_transaction():
            context.run_migrations()
        return

    connect_args = {"options": f"-csearch_path={search_path}"} if search_path else {}
    engine = create_engine(database_url(), poolclass=pool.NullPool, connect_args=connect_args)
    try:
        with engine.connect() as connection:
            default_schema = connection.dialect.default_schema_name

            def include_name(name: str | None, type_: str, parent_names: object) -> bool:
                """
                Исключает чужие схемы и служебную таблицу Alembic
                """
                if type_ == "schema":
                    return (name or default_schema) == schema
                return type_ != "table" or name != "alembic_version"

            context.configure(
                connection=connection,
                target_metadata=metadata,
                version_table_schema=schema,
                include_schemas=True,
                include_name=include_name,
            )
            with context.begin_transaction():
                context.run_migrations()
    finally:
        engine.dispose()
