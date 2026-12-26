"""
Сценарии экспортера: выгрузить блоки в архив, показать архив и слить его со стендом
"""

import logging
import os
import tempfile
from collections.abc import Callable, Iterator, Mapping, Sequence
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import UTC, datetime
from enum import StrEnum
from pathlib import Path
from typing import Final, Protocol

from services.common.backup_format.archive import ArchiveWriter
from services.common.backup_format.crypto import (
    BackupCryptoError,
    DecryptingReader,
    EncryptingWriter,
    WrongPassphraseError,
)
from services.common.backup_format.passphrase import WeakPassphraseError, require_strong
from services.common.backup_format.storage import BackupNotFoundError, BackupStorage
from services.common.db.admin import ConfigError
from services.exporter.archive import (
    BlockEntry,
    BlockLayout,
    ExportArchiveError,
    ExportManifest,
    StagedExport,
    TableEntry,
    extract_export,
)
from services.exporter.blocks import BLOCKS, BlockSpec, PreparedImport, ValueRewrites
from services.exporter.config import ExporterSettings
from services.exporter.conflicts import ConflictPolicy
from services.exporter.database import ExchangeError, ExportedBlock, TableResult
from services.exporter.files import FileMergeError, FileMergeResult, merge_tree
from services.exporter.keyring import KeyringError
from services.exporter.plan import BlockPlan

STAGING_PREFIX: Final = "octopus-export-"

logger = logging.getLogger("services.exporter")


class BlockSelectionError(Exception):
    """
    Выбраны блоки, которых нет в сборке, на стенде или в архиве
    """


class ExportMountError(Exception):
    """
    Том файлов или секретов блока не смонтирован
    """


# Ошибки, после которых импорт переходит к следующему блоку
BLOCK_ERRORS: Final = (ExchangeError, ExportMountError, FileMergeError, KeyringError, OSError)
# Ожидаемые ошибки сценариев: их текст показывается пользователю как есть
SERVICE_ERRORS: Final = (
    BackupCryptoError,
    BackupNotFoundError,
    BlockSelectionError,
    ConfigError,
    ExchangeError,
    ExportArchiveError,
    ExportMountError,
    WeakPassphraseError,
)


class ExchangeDatabase(Protocol):
    """
    Что сценариям нужно от базы стенда
    """

    def server_version(self) -> str:
        """
        Версия сервера для описи
        """

    def installed(self, schemas: list[str]) -> set[str]:
        """
        Схемы установленных блоков
        """

    def export(
        self, schemas: Mapping[str, str], path_for: Callable[[str, str], Path]
    ) -> dict[str, ExportedBlock]:
        """
        Выгрузить таблицы схем одним снимком
        """

    def plan(
        self, schema: str, tables: Mapping[str, TableEntry], *, allow_partial: bool
    ) -> BlockPlan:
        """
        Сопоставить таблицы архива со схемой стенда
        """

    def merge(
        self,
        schema: str,
        plan: BlockPlan,
        path_for: Callable[[str], Path],
        rewrites: ValueRewrites,
        *,
        dry_run: bool,
        on_conflict: ConflictPolicy,
        update_matched: bool,
    ) -> dict[str, TableResult]:
        """
        Добавить строки архива, которых нет на стенде, и обновить разрешённые политикой
        """


class BlockStatus(StrEnum):
    """
    Чем закончился импорт блока
    """

    IMPORTED = "imported"
    SKIPPED = "skipped"
    FAILED = "failed"


@dataclass(frozen=True, slots=True)
class BlockReport:
    """
    Итог импорта одного блока
    """

    name: str
    status: BlockStatus
    reasons: tuple[str, ...] = ()
    warnings: tuple[str, ...] = ()
    tables: dict[str, TableResult] = field(default_factory=dict)
    files: FileMergeResult | None = None
    restart: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class ImportReport:
    """
    Итог импорта архива
    """

    manifest: ExportManifest
    blocks: tuple[BlockReport, ...]
    dry_run: bool

    @property
    def failed(self) -> bool:
        """
        Хотя бы один блок не импортировался из-за ошибки
        """
        return any(block.status is BlockStatus.FAILED for block in self.blocks)

    @property
    def restart(self) -> tuple[str, ...]:
        """
        Сервисы, которые нужно перезапустить, чтобы они увидели изменения импорта
        """
        return tuple(dict.fromkeys(name for block in self.blocks for name in block.restart))


@dataclass(frozen=True, slots=True)
class CreatedExport:
    """
    Итог создания архива
    """

    path: Path
    manifest: ExportManifest


class ExportService:
    """
    Перенос данных блоков между стендами через зашифрованный архив
    """

    def __init__(
        self,
        settings: ExporterSettings,
        database: ExchangeDatabase,
        storage: BackupStorage,
        *,
        blocks: Mapping[str, BlockSpec] = BLOCKS,
        clock: Callable[[], datetime] = lambda: datetime.now(UTC),
    ) -> None:
        """
        Собрать сценарии из настроек, базы, каталога архивов и реестра блоков
        """
        self._settings = settings
        self._database = database
        self._storage = storage
        self._blocks = blocks
        self._clock = clock

    @property
    def blocks(self) -> Mapping[str, BlockSpec]:
        """
        Блоки этой сборки
        """
        return self._blocks

    def installed_blocks(self) -> list[str]:
        """
        Блоки сборки, схемы которых есть в базе стенда
        """
        schemas = self._database.installed([spec.schema for spec in self._blocks.values()])
        return [name for name, spec in self._blocks.items() if spec.schema in schemas]

    @staticmethod
    def check_passphrase(passphrase: str) -> None:
        """
        Проверить пароль нового архива до постановки задания
        """
        require_strong(passphrase)

    def export(self, passphrase: str, selected: Sequence[str] = ()) -> CreatedExport:
        """
        Выгрузить выбранные блоки (по умолчанию все установленные) в новый архив

        Архив пишется во временный файл .part и получает итоговое имя только целиком.
        """
        self.check_passphrase(passphrase)
        specs = self._export_selection(selected)
        self._check_export_mounts(specs)
        now = self._clock()
        self._storage.directory.mkdir(parents=True, exist_ok=True)
        path = self._storage.new_path(now)
        partial = self._storage.partial(path)
        try:
            with _staging() as staging:
                exported = self._database.export(
                    {spec.name: spec.schema for spec in specs},
                    lambda block, table: BlockLayout.of(staging, block).table(table),
                )
                manifest = self._write(partial, passphrase, staging, specs, exported, now)
            partial.replace(path)
        except BaseException:
            partial.unlink(missing_ok=True)
            raise
        return CreatedExport(path, manifest)

    def inspect(self, name: str, passphrase: str) -> ExportManifest:
        """
        Расшифровать архив целиком и сверить его с описью, ничего не меняя на стенде
        """
        with self._staged(name, passphrase) as staged:
            return staged.manifest

    def import_archive(
        self,
        name: str,
        passphrase: str,
        selected: Sequence[str] = (),
        *,
        dry_run: bool = False,
        allow_partial: bool = False,
        on_conflict: ConflictPolicy = ConflictPolicy.KEEP,
    ) -> ImportReport:
        """
        Добавить на стенд данные выбранных блоков архива, которых там ещё нет

        Записи, которые на стенде есть, но отличаются, меняются по on_conflict.
        Каждый блок импортируется отдельно: ошибка в одном не мешает остальным, а
        повторный запуск после сбоя досылает только недостающее.
        """
        with self._staged(name, passphrase) as staged:
            names = _import_selection(staged.manifest, selected)
            installed = set(self.installed_blocks())
            reports = tuple(
                self._import_block(staged, block, installed, dry_run, allow_partial, on_conflict)
                for block in names
            )
            return ImportReport(staged.manifest, reports, dry_run)

    def _export_selection(self, selected: Sequence[str]) -> list[BlockSpec]:
        """
        Блоки для выгрузки: выбранные или все установленные
        """
        installed = self.installed_blocks()
        if not selected:
            return [self._blocks[name] for name in installed]
        unknown = [name for name in selected if name not in self._blocks]
        absent = [name for name in selected if name in self._blocks and name not in installed]
        if unknown or absent:
            raise BlockSelectionError(_selection_message(unknown, absent, "на стенде"))
        return [self._blocks[name] for name in dict.fromkeys(selected)]

    def _check_export_mounts(self, specs: Sequence[BlockSpec]) -> None:
        """
        Убедиться, что тома файлов и секреты выбранных блоков доступны

        Без этой проверки архив молча вышел бы без файлов или ключей блока.
        """
        missing = [
            str(self._settings.section_dir(spec.files))
            for spec in specs
            if spec.files and not self._settings.section_dir(spec.files).is_dir()
        ]
        missing += [
            str(self._settings.secrets_dir / secret)
            for spec in specs
            for secret in spec.policy.secret_files
            if not (self._settings.secrets_dir / secret).is_file()
        ]
        if missing:
            raise ExportMountError(f"Не смонтированы тома или нет файлов: {', '.join(missing)}")

    def _write(
        self,
        target: Path,
        passphrase: str,
        staging: Path,
        specs: Sequence[BlockSpec],
        exported: Mapping[str, ExportedBlock],
        now: datetime,
    ) -> ExportManifest:
        """
        Записать зашифрованный архив: строки таблиц, файлы, секреты и опись
        """
        with target.open("wb") as output:
            writer = EncryptingWriter(output, passphrase)
            archive = ArchiveWriter(writer)
            blocks = {
                spec.name: self._add_block(archive, staging, spec, exported[spec.name])
                for spec in specs
            }
            manifest = ExportManifest(
                created_at=now.isoformat(timespec="seconds"),
                postgres_version=self._database.server_version(),
                blocks=blocks,
            )
            archive.add_manifest(manifest)
            archive.close()
            writer.finish()
            output.flush()
            os.fsync(output.fileno())
        return manifest

    def _add_block(
        self, archive: ArchiveWriter, staging: Path, spec: BlockSpec, exported: ExportedBlock
    ) -> BlockEntry:
        """
        Положить в архив части одного блока и вернуть его описание
        """
        source = BlockLayout.of(staging, spec.name)
        target = BlockLayout.of(Path(), spec.name)
        for table in exported.tables:
            archive.add_file(target.table(table).as_posix(), source.table(table))
        files = (
            archive.add_tree(target.files.as_posix(), self._settings.section_dir(spec.files))
            if spec.files
            else None
        )
        for secret in spec.policy.secret_files:
            archive.add_file(
                (target.secrets / secret).as_posix(), self._settings.secrets_dir / secret
            )
        return BlockEntry(
            schema=spec.schema,
            revision=exported.revision,
            tables=exported.tables,
            files=files,
            secrets=spec.policy.secret_files,
        )

    def _import_block(
        self,
        staged: StagedExport,
        name: str,
        installed: set[str],
        dry_run: bool,
        allow_partial: bool,
        on_conflict: ConflictPolicy,
    ) -> BlockReport:
        """
        Импортировать один блок: проверка схемы, файлы, правила блока, строки
        """
        spec = self._blocks.get(name)
        if spec is None:
            return BlockReport(name, BlockStatus.SKIPPED, ("блок неизвестен этой сборке",))
        if name not in installed:
            return BlockReport(name, BlockStatus.SKIPPED, ("блок не установлен на стенде",))
        entry = staged.manifest.blocks[name]
        try:
            plan = self._database.plan(spec.schema, entry.tables, allow_partial=allow_partial)
            if not plan.possible:
                return BlockReport(name, BlockStatus.SKIPPED, plan.problems, plan.warnings)
            layout = staged.layout(name)
            files = self._merge_files(spec, entry, layout, dry_run, on_conflict)
            prepared = (
                spec.policy.prepare_import(layout.secrets, self._settings.secrets, dry_run=dry_run)
                if set(spec.policy.secret_files) <= set(entry.secrets)
                else PreparedImport()
            )
            tables = self._database.merge(
                spec.schema,
                plan,
                layout.table,
                prepared.rewrites,
                dry_run=dry_run,
                on_conflict=on_conflict,
                update_matched=spec.policy.update_matched,
            )
        except BLOCK_ERRORS as error:
            logger.error("Блок %s не импортирован: %s", name, error)
            return BlockReport(name, BlockStatus.FAILED, (str(error),))
        return BlockReport(
            name, BlockStatus.IMPORTED, (), plan.warnings, tables, files, prepared.restart
        )

    def _merge_files(
        self,
        spec: BlockSpec,
        entry: BlockEntry,
        layout: BlockLayout,
        dry_run: bool,
        on_conflict: ConflictPolicy,
    ) -> FileMergeResult | None:
        """
        Слить файлы раздела раньше строк: лишний файл безвреден, а строка без файла — нет
        """
        if not spec.files or entry.files is None:
            return None
        target = self._settings.section_dir(spec.files)
        if not target.is_dir():
            raise ExportMountError(f"Не смонтирован том раздела: {target}")
        return merge_tree(
            layout.files,
            target,
            owner=self._settings.files_owner,
            dry_run=dry_run,
            overwrite=on_conflict is ConflictPolicy.ARCHIVE,
        )

    @contextmanager
    def _staged(self, name: str, passphrase: str) -> Iterator[StagedExport]:
        """
        Распаковать архив во временный каталог, который удаляется после работы
        """
        path = self._storage.resolve(name)
        with _staging() as staging, path.open("rb") as source:
            try:
                reader = DecryptingReader(source, passphrase)
            except WrongPassphraseError as error:
                raise WrongPassphraseError("Пароль не подходит к этому архиву") from error
            yield extract_export(reader, staging)


def _import_selection(manifest: ExportManifest, selected: Sequence[str]) -> list[str]:
    """
    Блоки архива для импорта: выбранные или все
    """
    if not selected:
        return list(manifest.blocks)
    absent = [name for name in selected if name not in manifest.blocks]
    if absent:
        raise BlockSelectionError(_selection_message([], absent, "в архиве"))
    return list(dict.fromkeys(selected))


def _selection_message(unknown: Sequence[str], absent: Sequence[str], where: str) -> str:
    """
    Описание неверного выбора блоков
    """
    parts = [f"неизвестные блоки: {', '.join(unknown)}"] if unknown else []
    parts += [f"нет {where}: {', '.join(absent)}"] if absent else []
    return "; ".join(parts)


@contextmanager
def _staging() -> Iterator[Path]:
    """
    Временный каталог для строк таблиц и распакованного архива
    """
    with tempfile.TemporaryDirectory(prefix=STAGING_PREFIX) as directory:
        yield Path(directory)
