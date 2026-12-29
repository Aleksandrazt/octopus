"""
Блоки приложения, данные которых переносит экспортер, и их особые правила

Блок — сервис со своей схемой PostgreSQL и, возможно, томом файлов. Общий движок
переносит строки таблиц и файлы одинаково для всех блоков, а то, что знает только
блок (например, ключи шифрования Credentials), подключается политикой.
"""

import logging
import os
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import ClassVar, Final

from services.exporter.keyring import merge_keyring

CREDENTIALS_KEYS_FILE: Final = "credentials_keys"
CREDENTIALS_SERVICE: Final = "credentials"
KEY_ID_COLUMN: Final = "key_id"
SECRET_FILE_MODE: Final = 0o644

logger = logging.getLogger("services.exporter")

# Замены значений в колонках строк архива: {колонка: {старое значение: новое}}
type ValueRewrites = Mapping[str, Mapping[str, str]]


@dataclass(frozen=True, slots=True)
class SecretsLayout:
    """
    Где лежат общие секреты стенда и копии, которые secrets-init раскладывает сервисам

    services — каталог, куда смонтированы тома secrets-<сервис>; без него копии не
    обновляются, и сервису нужен перезапуск через secrets-init.
    """

    master: Path
    services: Path | None = None

    def service_file(self, service: str, name: str) -> Path | None:
        """
        Копия секрета в томе сервиса, если этот том смонтирован
        """
        if self.services is None or not (self.services / service).is_dir():
            return None
        return self.services / service / name


@dataclass(frozen=True, slots=True)
class PreparedImport:
    """
    Что политика блока сделала перед вставкой строк

    rewrites — замены значений в строках архива, restart — сервисы, которые нужно
    перезапустить, чтобы они увидели изменения (например, новые ключи).
    """

    rewrites: ValueRewrites = field(default_factory=dict)
    restart: tuple[str, ...] = ()


class BlockPolicy:
    """
    Правила блока по умолчанию: только строки таблиц и файлы раздела
    """

    secret_files: ClassVar[tuple[str, ...]] = ()
    # Можно ли переписать запись стенда с другим id, совпавшую по уникальному ключу
    update_matched: ClassVar[bool] = True

    def prepare_import(
        self, staged_secrets: Path, secrets: SecretsLayout, *, dry_run: bool
    ) -> PreparedImport:
        """
        Подготовить стенд к строкам блока и вернуть замены значений в них
        """
        return PreparedImport()


class CredentialsKeysPolicy(BlockPolicy):
    """
    Записи Credentials зашифрованы мастер-ключом, поэтому ключ едет вместе с ними

    При импорте ключи архива добавляются к ключам стенда, а id ключа в записях
    приводится к id на стенде. Ключи пишутся и в общий том secrets, и в копию в томе
    Credentials: встретив незнакомый ключ, сервис перечитывает её сам. Если том
    Credentials не смонтирован, отчёт просит перезапустить сервис.
    """

    secret_files: ClassVar[tuple[str, ...]] = (CREDENTIALS_KEYS_FILE,)
    # Шифротекст привязан к id записи: под чужим id он не расшифруется
    update_matched: ClassVar[bool] = False

    def prepare_import(
        self, staged_secrets: Path, secrets: SecretsLayout, *, dry_run: bool
    ) -> PreparedImport:
        """
        Добавить ключи архива в файл ключей стенда и вернуть переименование их id
        """
        incoming = (staged_secrets / CREDENTIALS_KEYS_FILE).read_text("utf-8").strip()
        target = secrets.master / CREDENTIALS_KEYS_FILE
        current = target.read_text("utf-8").strip() if target.is_file() else ""
        merge = merge_keyring(current, incoming)
        copy = secrets.service_file(CREDENTIALS_SERVICE, CREDENTIALS_KEYS_FILE)
        if merge.changed and not dry_run:
            _write_atomically(target, merge.text)
            if copy is not None:
                _write_atomically(copy, merge.text)
            logger.info("Добавлены ключи Credentials: %s", ", ".join(merge.added))
        renamed = {old: new for old, new in merge.renamed.items() if old != new}
        return PreparedImport(
            rewrites={KEY_ID_COLUMN: renamed} if renamed else {},
            restart=(CREDENTIALS_SERVICE,) if merge.changed and copy is None else (),
        )


def _write_atomically(target: Path, text: str) -> None:
    """
    Записать файл секрета через временный файл, чтобы сбой не оставил его пустым
    """
    temporary = target.with_name(f".{target.name}.tmp")
    temporary.write_text(text, "utf-8")
    os.chmod(temporary, SECRET_FILE_MODE)
    temporary.replace(target)


@dataclass(frozen=True, slots=True)
class BlockSpec:
    """
    Что переносится у блока: схема базы, раздел файлов и особые правила
    """

    name: str
    schema: str
    files: str | None = None
    policy: BlockPolicy = field(default_factory=BlockPolicy)


BLOCKS: Final[dict[str, BlockSpec]] = {
    spec.name: spec
    for spec in (
        BlockSpec("credentials", "credentials", policy=CredentialsKeysPolicy()),
        BlockSpec("development", "development"),
        BlockSpec("workflow", "workflow"),
        BlockSpec("diary", "diary", files="diary"),
        BlockSpec("tracker", "tracker", files="tracker"),
        BlockSpec("publications", "publications", files="publications"),
        BlockSpec("planner", "planner"),
        BlockSpec("wishlist", "wishlist"),
        BlockSpec("notes", "notes"),
        BlockSpec("museum", "museum", files="museum"),
        BlockSpec("moodboards", "moodboards", files="moodboards"),
        BlockSpec("care", "care", files="care"),
        BlockSpec("roadmap", "roadmap", files="roadmap"),
        BlockSpec("achievements", "achievements"),
    )
}
