"""
Точка входа одноразового контейнера db-init
"""

import logging
import os
import sys

import psycopg

from services.db_init.config import AdminSettings, ConfigError, env_dir, load_accounts
from services.db_init.provisioner import DatabaseProvisioner

logger = logging.getLogger("services.db_init")


def connect(settings: AdminSettings) -> psycopg.Connection:
    """
    Подключиться к базе от имени администратора
    """
    return psycopg.connect(
        host=settings.host,
        port=settings.port,
        dbname=settings.database,
        user=settings.user,
        password=settings.password,
        autocommit=True,
    )


def main() -> int:
    """
    Прочитать настройки, подготовить роли и схемы и вернуть код завершения
    """
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    try:
        settings = AdminSettings.from_env(os.environ)
        accounts = load_accounts(env_dir(), settings.database)
    except ConfigError as error:
        logger.error("Преднастройка базы не запущена: %s", error)
        return 1
    with connect(settings) as connection:
        reports = DatabaseProvisioner(connection).provision(accounts)
    for report in reports:
        logger.info(
            "%s: роль %s — %s, схема %s — %s",
            report.service,
            report.role,
            report.role_outcome,
            report.schema,
            report.schema_outcome,
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())
