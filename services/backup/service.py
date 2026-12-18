"""
Сценарии резервного копирования: создать копию, проверить её и восстановить стенд
"""

import logging
import os
import shutil
import tempfile
from collections.abc import Callable, Iterable, Iterator, Sequence
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Final, Protocol

from services.backup.archive import (
    DATABASE_NAME,
    FILES_DIR,
    SECRETS_DIR,
    Manifest,
    StagedBackup,
    extract,
)
from services.backup.config import BackupSettings
from services.common.backup_format.archive import ArchiveWriter, regular_files
from services.common.backup_format.crypto import DecryptingReader, EncryptingWriter
from services.common.backup_format.storage import BackupStorage
from services.common.backup_format.volumes import FILES_OWNER, mounted_sections
from services.common.db.admin import ServiceAccount, load_accounts

ADMIN_PASSWORD_FILE: Final = "postgres_password"
SECRET_FILE_MODE: Final = 0o644
STAGING_PREFIX: Final = "octopus-backup-"
INCOMING_DIR: Final = ".restore-incoming"

logger = logging.getLogger("services.backup")


class BackupMountError(Exception):
    """
    Тома, которые копирует или восстанавливает сервис, не смонтированы
    """


class DatabaseBackup(Protocol):
    """
    Что сценариям нужно от базы стенда
    """

    @property
    def database(self) -> str:
        """
        Имя базы стенда
        """

    def server_version(self) -> str:
        """
        Версия сервера для описи
        """

    def dump(self, target: Path) -> None:
        """
        Сохранить базу в файл
        """

    def replace(self, dump: Path, accounts: Sequence[ServiceAccount], admin_password: str) -> None:
        """
        Заменить базу дампом и задать ролям пароли из копии
        """


@dataclass(frozen=True, slots=True)
class CreatedBackup:
    """
    Итог создания копии
    """

    path: Path
    manifest: Manifest
    removed: list[Path]


class BackupService:
    """
    Копия стенда: база, том secrets и тома файлов разделов в одном зашифрованном файле
    """

    def __init__(
        self,
        settings: BackupSettings,
        database: DatabaseBackup,
        storage: BackupStorage,
        *,
        clock: Callable[[], datetime] = lambda: datetime.now(UTC),
    ) -> None:
        """
        Собрать сценарии из настроек, базы и каталога копий
        """
        self._settings = settings
        self._database = database
        self._storage = storage
        self._clock = clock

    def create(self, passphrase: str) -> CreatedBackup:
        """
        Сделать копию и удалить копии сверх лимита

        Копия пишется во временный файл .part и получает итоговое имя только целиком,
        поэтому прерванный запуск не оставляет файла, похожего на готовую копию.
        """
        self._check_mounts()
        sections = mounted_sections(self._settings.volumes_dir)
        now = self._clock()
        self._storage.directory.mkdir(parents=True, exist_ok=True)
        path = self._storage.new_path(now)
        partial = self._storage.partial(path)
        try:
            with _staging() as staging:
                dump = staging / DATABASE_NAME
                self._database.dump(dump)
                manifest = self._write(partial, passphrase, dump, sections, now)
            partial.replace(path)
        except BaseException:
            partial.unlink(missing_ok=True)
            raise
        return CreatedBackup(path, manifest, self._storage.prune(now))

    def verify(self, name: str, passphrase: str) -> Manifest:
        """
        Расшифровать копию целиком и сверить её с описью, ничего не меняя на стенде
        """
        with self._staged(name, passphrase) as staged:
            return staged.manifest

    def restore(self, name: str, passphrase: str) -> Manifest:
        """
        Заменить базу, секреты и файлы разделов содержимым копии

        Копия сначала распаковывается и проверяется целиком; стенд меняется только
        после этого. Секреты, которых нет в копии, остаются: их роли уже есть в базе.
        """
        with self._staged(name, passphrase) as staged:
            self._check_mounts(staged.manifest.sections)
            accounts = load_accounts(staged.secrets)
            admin_password = (staged.secrets / ADMIN_PASSWORD_FILE).read_text("utf-8").strip()
            self._database.replace(staged.database_dump, accounts, admin_password)
            logger.info("База %s восстановлена", self._database.database)
            _overwrite_secrets(staged.secrets, self._settings.secrets_dir)
            logger.info("Секреты восстановлены в %s", self._settings.secrets_dir)
            for section in staged.manifest.sections:
                _replace_tree(staged.section(section), self._settings.section_dir(section))
                logger.info("Файлы раздела %s восстановлены", section)
            return staged.manifest

    def _write(
        self,
        target: Path,
        passphrase: str,
        dump: Path,
        sections: Iterable[str],
        now: datetime,
    ) -> Manifest:
        """
        Записать зашифрованный архив: дамп, секреты, файлы разделов и опись
        """
        with target.open("wb") as output:
            writer = EncryptingWriter(output, passphrase)
            archive = ArchiveWriter(writer)
            archive.add_file(DATABASE_NAME, dump)
            secrets = archive.add_tree(SECRETS_DIR, self._settings.secrets_dir)
            stats = {
                name: archive.add_tree(f"{FILES_DIR}/{name}", self._settings.section_dir(name))
                for name in sections
            }
            manifest = Manifest(
                created_at=now.isoformat(timespec="seconds"),
                database=self._database.database,
                postgres_version=self._database.server_version(),
                secrets=secrets,
                sections=stats,
            )
            archive.add_manifest(manifest)
            archive.close()
            writer.finish()
            output.flush()
            os.fsync(output.fileno())
        return manifest

    @contextmanager
    def _staged(self, name: str, passphrase: str) -> Iterator[StagedBackup]:
        """
        Распаковать копию во временный каталог, который удаляется после работы
        """
        path = self._storage.resolve(name)
        with _staging() as staging, path.open("rb") as source:
            yield extract(DecryptingReader(source, passphrase), staging)

    def _check_mounts(self, sections: Iterable[str] = ()) -> None:
        """
        Убедиться до начала работы, что том secrets и тома разделов смонтированы

        Без этой проверки копия пустого каталога молча потеряла бы файлы раздела.
        Раздел описи принимается, только если его том смонтирован подкаталогом
        каталога томов: имя из чужой описи не выведет восстановление за его пределы.
        """
        mounted = set(mounted_sections(self._settings.volumes_dir))
        secrets = self._settings.secrets_dir
        missing = [] if secrets.is_dir() else [secrets]
        missing += [self._settings.section_dir(name) for name in sections if name not in mounted]
        if missing:
            raise BackupMountError(f"Не смонтированы тома: {', '.join(map(str, missing))}")


@contextmanager
def _staging() -> Iterator[Path]:
    """
    Временный каталог для дампа и распакованной копии
    """
    with tempfile.TemporaryDirectory(prefix=STAGING_PREFIX) as directory:
        yield Path(directory)


def _overwrite_secrets(source: Path, target: Path) -> None:
    """
    Записать секреты из копии поверх текущих через временный файл
    """
    for path in regular_files(source):
        destination = target / path.relative_to(source)
        temporary = destination.with_name(f".{destination.name}.tmp")
        shutil.copyfile(path, temporary)
        os.chmod(temporary, SECRET_FILE_MODE)
        temporary.replace(destination)


def _replace_tree(source: Path, target: Path) -> None:
    """
    Сделать содержимое тома раздела точной копией каталога из копии

    Файлы копии сначала целиком копируются во временный каталог на том же томе: если
    не хватит места, текущие файлы останутся нетронутыми. Затем текущие удаляются, а
    новые переносятся переименованием, которое не требует места. Сам каталог тома не
    удаляется: это точка монтирования.
    """
    incoming = target / INCOMING_DIR
    _remove(incoming)
    try:
        if source.is_dir():
            shutil.copytree(source, incoming)
        else:
            incoming.mkdir()
    except OSError:
        _remove(incoming)
        raise
    for child in target.iterdir():
        if child != incoming:
            _remove(child)
    for child in incoming.iterdir():
        child.rename(target / child.name)
    incoming.rmdir()
    _chown_tree(target, FILES_OWNER)


def _remove(path: Path) -> None:
    """
    Удалить файл или каталог, если он есть
    """
    if path.is_dir() and not path.is_symlink():
        shutil.rmtree(path)
    else:
        path.unlink(missing_ok=True)


def _chown_tree(root: Path, owner: int) -> None:
    """
    Отдать файлы тома пользователю сервисов; без прав root (в тестах) ничего не делает
    """
    if not hasattr(os, "chown") or os.geteuid() != 0:
        return
    for path in [root, *root.rglob("*")]:
        os.chown(path, owner, owner, follow_symlinks=False)
