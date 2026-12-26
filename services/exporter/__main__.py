"""
Точка входа контейнера exporter

serve запускает HTTP-сервис раздела «Перенос данных». Остальные команды выполняются
разово: blocks, list, export [--blocks ...], inspect <архив>,
import <архив> [--blocks ...] [--dry-run] [--allow-partial]
[--on-conflict keep|newer|archive],
installer [--archive <архив>] [--allow-dirty]. Вместо имени архива можно указать
latest — самый новый.
"""

import argparse
import logging
import os
import sys
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Final

from services.common.backup_format.passphrase import UsageError, read_passphrase
from services.common.backup_format.storage import BackupStorage
from services.exporter.archive import ExportManifest
from services.exporter.config import (
    EMPTY_MESSAGE,
    PASSPHRASE_PROMPT,
    PASSPHRASE_VARIABLE,
    ExporterSettings,
)
from services.exporter.conflicts import ConflictPolicy
from services.exporter.database import ExchangeError, PostgresExchange
from services.exporter.installer import GitRepository, InstallerBuilder, InstallerError
from services.exporter.service import SERVICE_ERRORS, ExportService, ImportReport

MIB: Final = 2**20
EXPECTED_ERRORS: Final = (*SERVICE_ERRORS, InstallerError, UsageError)
# Порт открыт только в сети стенда, снаружи сервис доступен через Gateway
SERVE_HOST: Final = "0.0.0.0"  # noqa: S104
SERVE_PORT: Final = 8000

logger = logging.getLogger("services.exporter")


def describe(manifest: ExportManifest) -> None:
    """
    Вывести опись архива
    """
    logger.info("Архив от %s, PostgreSQL %s", manifest.created_at, manifest.postgres_version)
    for name, block in manifest.blocks.items():
        files = f", файлов {block.files.files}" if block.files else ""
        logger.info(
            "  %s: версия схемы %s, таблиц %d, строк %d%s",
            name,
            block.revision or "—",
            len(block.tables),
            block.rows,
            files,
        )


def report(result: ImportReport) -> None:
    """
    Вывести итог импорта по блокам
    """
    prefix = "Проверка без изменений. " if result.dry_run else ""
    logger.info("%sИмпорт архива от %s", prefix, result.manifest.created_at)
    for block in result.blocks:
        logger.info("[%s] %s", block.status.value, block.name)
        for reason in block.reasons:
            logger.info("    причина: %s", reason)
        for warning in block.warnings:
            logger.info("    внимание: %s", warning)
        for table, counts in block.tables.items():
            logger.info(
                "    %s: добавлено %d из %d, обновлено %d, пропущено %d, "
                "совпали с записями стенда %d",
                table,
                counts.inserted,
                counts.offered,
                counts.updated,
                counts.skipped,
                counts.matched,
            )
            if counts.kept:
                logger.info(
                    "    внимание: %s: %d записей стенда отличаются от архива и не изменены",
                    table,
                    counts.kept,
                )
            if counts.ambiguous:
                logger.info(
                    "    %s: %d строк совпали сразу с несколькими записями стенда и не связаны",
                    table,
                    counts.ambiguous,
                )
        if block.files:
            logger.info(
                "    файлы: добавлено %d, заменено %d, уже были %d, конфликтов %d",
                block.files.copied,
                block.files.replaced,
                block.files.identical,
                len(block.files.conflicts),
            )
            if block.files.conflicts:
                logger.info(
                    "    внимание: файлы: %d отличаются от архива и не заменены",
                    len(block.files.conflicts),
                )
            for conflict in block.files.conflicts:
                logger.info("    оставлен файл стенда, в архиве другой: %s", conflict)
    if result.restart and not result.dry_run:
        services = " ".join(result.restart)
        logger.info(
            "Добавлены ключи: выполни docker compose run --rm secrets-init "
            "и docker compose restart %s",
            services,
        )


def list_blocks(service: ExportService, storage: BackupStorage, args: argparse.Namespace) -> None:
    """
    Перечислить блоки, установленные на стенде
    """
    for name in service.installed_blocks():
        logger.info(name)


def list_archives(service: ExportService, storage: BackupStorage, args: argparse.Namespace) -> None:
    """
    Перечислить архивы от старых к новым
    """
    archives = storage.backups()
    if not archives:
        logger.info(EMPTY_MESSAGE.format(directory=storage.directory))
    for path in archives:
        logger.info("%s  %.1f МиБ", path.name, path.stat().st_size / MIB)


def export(service: ExportService, storage: BackupStorage, args: argparse.Namespace) -> None:
    """
    Выгрузить блоки в новый архив
    """
    created = service.export(
        read_passphrase(PASSPHRASE_VARIABLE, confirm=True, prompt=PASSPHRASE_PROMPT), args.blocks
    )
    logger.info("Создан архив %s (%.1f МиБ)", created.path.name, created.path.stat().st_size / MIB)
    describe(created.manifest)


def inspect(service: ExportService, storage: BackupStorage, args: argparse.Namespace) -> None:
    """
    Проверить архив и показать его опись
    """
    describe(
        service.inspect(
            args.name, read_passphrase(PASSPHRASE_VARIABLE, confirm=False, prompt=PASSPHRASE_PROMPT)
        )
    )
    logger.info("Архив %s цел", args.name)


def import_archive(
    service: ExportService, storage: BackupStorage, args: argparse.Namespace
) -> None:
    """
    Слить данные архива со стендом без дублей
    """
    result = service.import_archive(
        args.name,
        read_passphrase(PASSPHRASE_VARIABLE, confirm=False, prompt=PASSPHRASE_PROMPT),
        args.blocks,
        dry_run=args.dry_run,
        allow_partial=args.allow_partial,
        on_conflict=args.on_conflict,
    )
    report(result)
    if result.failed:
        raise ExchangeError("Не все блоки импортированы, подробности выше")


def build_installer(
    service: ExportService, storage: BackupStorage, args: argparse.Namespace
) -> None:
    """
    Собрать установщик в каталог архивов, по желанию с архивом данных внутри
    """
    settings = ExporterSettings.from_env(os.environ)
    if settings.repository_dir is None:
        raise UsageError("Репозиторий не подключён: задай EXPORT_REPOSITORY_DIR")
    builder = InstallerBuilder(
        GitRepository(settings.repository_dir), storage.directory, lambda: datetime.now(UTC)
    )
    data = storage.resolve(args.archive) if args.archive else None
    built = builder.build(data_archive=data, allow_dirty=args.allow_dirty)
    for change in built.changes:
        logger.info("не попало в установщик: %s", change)
    logger.info("Установщик %s (коммит %s)", built.path.name, built.commit)
    if built.data:
        logger.info("Данные %s зашифрованы паролем архива: передай его отдельно", built.data)


COMMANDS: Final[dict[str, Callable[[ExportService, BackupStorage, argparse.Namespace], None]]] = {
    "blocks": list_blocks,
    "list": list_archives,
    "export": export,
    "inspect": inspect,
    "import": import_archive,
    "installer": build_installer,
}


def _blocks(value: str) -> list[str]:
    """
    Список блоков через запятую
    """
    return [name.strip() for name in value.split(",") if name.strip()]


def parse_args(argv: list[str]) -> argparse.Namespace:
    """
    Разобрать команду и её аргументы
    """
    parser = argparse.ArgumentParser(prog="exporter", description="Перенос данных «Осьминога»")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("serve", help="HTTP-сервис раздела «Перенос данных»")
    commands.add_parser("blocks", help="блоки, установленные на стенде")
    commands.add_parser("list", help="перечислить архивы")
    export_parser = commands.add_parser("export", help="выгрузить блоки в архив")
    export_parser.add_argument(
        "--blocks", type=_blocks, default=[], help="блоки через запятую; по умолчанию все"
    )
    inspect_parser = commands.add_parser("inspect", help="проверить архив, ничего не меняя")
    inspect_parser.add_argument("name", help="имя файла архива или latest")
    import_parser = commands.add_parser("import", help="добавить данные архива без дублей")
    import_parser.add_argument("name", help="имя файла архива или latest")
    import_parser.add_argument(
        "--blocks", type=_blocks, default=[], help="блоки через запятую; по умолчанию все"
    )
    import_parser.add_argument(
        "--dry-run", action="store_true", help="посчитать, что добавится, и откатить"
    )
    import_parser.add_argument(
        "--allow-partial",
        action="store_true",
        help="импортировать, даже если в сборке стенда нет части таблиц или колонок архива",
    )
    import_parser.add_argument(
        "--on-conflict",
        type=ConflictPolicy,
        choices=list(ConflictPolicy),
        default=ConflictPolicy.KEEP,
        help="запись есть и на стенде, и в архиве: оставить (keep), взять более новую "
        "(newer) или взять из архива (archive)",
    )
    installer_parser = commands.add_parser("installer", help="собрать установщик")
    installer_parser.add_argument("--archive", help="положить в установщик архив данных")
    installer_parser.add_argument(
        "--allow-dirty",
        action="store_true",
        help="собрать, даже если есть незакоммиченные изменения: они не попадут в установщик",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    """
    Выполнить команду и вернуть код завершения
    """
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    args = parse_args(sys.argv[1:] if argv is None else argv)
    if args.command == "serve":
        # Веб-сервер нужен только этой команде: выгрузка, импорт и тесты обходятся без него
        import uvicorn

        uvicorn.run("services.exporter.main:app", host=SERVE_HOST, port=SERVE_PORT)
        return 0
    try:
        settings = ExporterSettings.from_env(os.environ)
        storage = settings.archive_storage()
        service = ExportService(settings, PostgresExchange(settings.admin), storage)
        COMMANDS[args.command](service, storage, args)
    except EXPECTED_ERRORS as error:
        logger.error("Ошибка: %s", error)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
