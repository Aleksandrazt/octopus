"""
Точка входа одноразового контейнера backup

Команды: create, list, verify <копия>, restore <копия> [--yes]. Вместо имени копии
можно указать latest — самую новую.
"""

import argparse
import getpass
import logging
import os
import sys
from collections.abc import Callable
from typing import Final

from services.backup.archive import ArchiveError, Manifest
from services.backup.config import BackupConfigError, BackupSettings
from services.backup.crypto import BackupCryptoError
from services.backup.postgres import DatabaseBackupError, PostgresBackup
from services.backup.service import BackupMountError, BackupService
from services.backup.storage import BackupNotFoundError, BackupStorage
from services.common.config import secret_setting
from services.db_init.config import ConfigError

PASSPHRASE_VARIABLE: Final = "BACKUP_PASSPHRASE"
MIN_PASSPHRASE_LENGTH: Final = 12
CONFIRM_ANSWER: Final = "да"
EXPECTED_ERRORS: Final = (
    ArchiveError,
    BackupConfigError,
    BackupCryptoError,
    BackupMountError,
    BackupNotFoundError,
    ConfigError,
    DatabaseBackupError,
)

logger = logging.getLogger("services.backup")


class UsageError(Exception):
    """
    Команда запущена без нужных данных: пароля или подтверждения
    """


def read_passphrase(*, confirm: bool) -> str:
    """
    Пароль копии из BACKUP_PASSPHRASE(_FILE) или, в терминале, с клавиатуры
    """
    passphrase = secret_setting(PASSPHRASE_VARIABLE)
    if not passphrase and sys.stdin.isatty():
        passphrase = getpass.getpass("Пароль копии: ")
        if confirm and getpass.getpass("Повтори пароль: ") != passphrase:
            raise UsageError("Пароли не совпадают")
    if not passphrase:
        raise UsageError(f"Задай {PASSPHRASE_VARIABLE} в .env или запусти команду в терминале")
    if confirm and len(passphrase) < MIN_PASSPHRASE_LENGTH:
        raise UsageError(f"Пароль копии короче {MIN_PASSPHRASE_LENGTH} символов")
    return passphrase


def describe(manifest: Manifest) -> None:
    """
    Вывести опись копии
    """
    logger.info(
        "Копия от %s: база %s (PostgreSQL %s), секретов %d",
        manifest.created_at,
        manifest.database,
        manifest.postgres_version,
        manifest.secrets.files,
    )
    for name, stats in manifest.sections.items():
        logger.info("  %s: файлов %d, %.1f МиБ", name, stats.files, stats.bytes / 2**20)


def create(service: BackupService, storage: BackupStorage, args: argparse.Namespace) -> None:
    """
    Создать копию и удалить старые
    """
    created = service.create(read_passphrase(confirm=True))
    logger.info(
        "Создана копия %s (%.1f МиБ)", created.path.name, created.path.stat().st_size / 2**20
    )
    describe(created.manifest)
    for path in created.removed:
        logger.info("Удалён старый файл %s", path.name)


def list_backups(service: BackupService, storage: BackupStorage, args: argparse.Namespace) -> None:
    """
    Перечислить копии от старых к новым
    """
    backups = storage.backups()
    if not backups:
        logger.info("В %s нет копий", storage.directory)
    for path in backups:
        logger.info("%s  %.1f МиБ", path.name, path.stat().st_size / 2**20)


def verify(service: BackupService, storage: BackupStorage, args: argparse.Namespace) -> None:
    """
    Проверить, что копия расшифровывается и совпадает с описью
    """
    describe(service.verify(args.name, read_passphrase(confirm=False)))
    logger.info("Копия %s цела", args.name)


def restore(service: BackupService, storage: BackupStorage, args: argparse.Namespace) -> None:
    """
    Восстановить стенд из копии после подтверждения
    """
    path = storage.resolve(args.name)
    if not args.yes:
        if not sys.stdin.isatty():
            raise UsageError("Без терминала восстановление запускается только с ключом --yes")
        answer = input(
            f"База, секреты и файлы стенда будут заменены копией {path.name}. "
            f"Введи «{CONFIRM_ANSWER}», чтобы продолжить: "
        )
        if answer.strip().lower() != CONFIRM_ANSWER:
            raise UsageError("Восстановление отменено")
    describe(service.restore(path.name, read_passphrase(confirm=False)))
    logger.info("Стенд восстановлен из %s; запусти его: docker compose up -d --wait", path.name)


COMMANDS: Final[dict[str, Callable[[BackupService, BackupStorage, argparse.Namespace], None]]] = {
    "create": create,
    "list": list_backups,
    "verify": verify,
    "restore": restore,
}


def parse_args(argv: list[str]) -> argparse.Namespace:
    """
    Разобрать команду и её аргументы
    """
    parser = argparse.ArgumentParser(prog="backup", description="Резервные копии «Дирижёра»")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("create", help="создать копию и удалить старые")
    commands.add_parser("list", help="перечислить копии")
    verify_parser = commands.add_parser("verify", help="проверить копию, ничего не меняя")
    verify_parser.add_argument("name", help="имя файла копии или latest")
    restore_parser = commands.add_parser("restore", help="восстановить стенд из копии")
    restore_parser.add_argument("name", help="имя файла копии или latest")
    restore_parser.add_argument("--yes", action="store_true", help="не спрашивать подтверждение")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    """
    Выполнить команду и вернуть код завершения
    """
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    args = parse_args(sys.argv[1:] if argv is None else argv)
    try:
        settings = BackupSettings.from_env(os.environ)
        storage = BackupStorage(settings.backup_dir, settings.keep)
        service = BackupService(settings, PostgresBackup(settings.admin), storage)
        COMMANDS[args.command](service, storage, args)
    except (UsageError, *EXPECTED_ERRORS) as error:
        logger.error("Ошибка: %s", error)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
