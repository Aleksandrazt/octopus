"""
Слияние файлов раздела из архива с томом стенда

Файл, которого нет на стенде, копируется. Такой же файл пропускается. Файл с тем же
именем, но другим содержимым по умолчанию остаётся как есть, а его имя попадает в отчёт.
Заменяет его только overwrite. Файлы стенда импорт никогда не удаляет.
"""

import hashlib
import os
import shutil
from dataclasses import dataclass, field
from pathlib import Path
from typing import Final

from services.common.backup_format.archive import regular_files

HASH_CHUNK_BYTES: Final = 1024 * 1024


class FileMergeError(Exception):
    """
    Файл архива нельзя положить в том раздела
    """


@dataclass(frozen=True, slots=True)
class FileMergeResult:
    """
    Итог слияния файлов раздела
    """

    copied: int = 0
    identical: int = 0
    conflicts: tuple[str, ...] = field(default=())
    replaced: int = 0


def merge_tree(
    source: Path, target: Path, *, owner: int | None, dry_run: bool, overwrite: bool = False
) -> FileMergeResult:
    """
    Скопировать в том раздела файлы архива, которых там нет; overwrite заменяет отличающиеся

    Каждый файл пишется во временный «.имя.tmp» рядом и переименовывается целиком,
    поэтому прерванный импорт не оставит обрезанного файла под настоящим именем.
    """
    if not source.is_dir():
        return FileMergeResult()
    copied = identical = replaced = 0
    conflicts: list[str] = []
    root = target.resolve()
    for path in regular_files(source):
        relative = path.relative_to(source)
        destination = target / relative
        if not destination.resolve().is_relative_to(root):
            raise FileMergeError(f"{relative.as_posix()}: путь ведёт за пределы тома раздела")
        if destination.exists():
            if _same_content(path, destination):
                identical += 1
                continue
            if not overwrite or not destination.is_file():
                conflicts.append(relative.as_posix())
                continue
            replaced += 1
        else:
            copied += 1
        if not dry_run:
            _copy(path, destination, root, owner)
    return FileMergeResult(copied, identical, tuple(conflicts), replaced)


def _same_content(left: Path, right: Path) -> bool:
    """
    Одинаково ли содержимое двух файлов
    """
    if not right.is_file() or left.stat().st_size != right.stat().st_size:
        return False
    return _digest(left) == _digest(right)


def _digest(path: Path) -> bytes:
    """
    SHA-256 содержимого файла
    """
    digest = hashlib.sha256()
    with path.open("rb") as source:
        while chunk := source.read(HASH_CHUNK_BYTES):
            digest.update(chunk)
    return digest.digest()


def _copy(source: Path, destination: Path, root: Path, owner: int | None) -> None:
    """
    Скопировать файл через временный и отдать новые каталоги и файл владельцу тома
    """
    created = _make_parents(destination.parent, root)
    temporary = destination.with_name(f".{destination.name}.tmp")
    try:
        shutil.copyfile(source, temporary)
        temporary.replace(destination)
    except OSError:
        temporary.unlink(missing_ok=True)
        raise
    for path in [*created, destination]:
        _chown(path, owner)


def _make_parents(directory: Path, root: Path) -> list[Path]:
    """
    Создать недостающие каталоги внутри тома и вернуть созданные
    """
    missing = [parent for parent in [directory, *directory.parents] if not parent.exists()]
    missing = [path for path in missing if path.resolve().is_relative_to(root)]
    directory.mkdir(parents=True, exist_ok=True)
    return sorted(missing)


def _chown(path: Path, owner: int | None) -> None:
    """
    Отдать файл пользователю сервисов; без прав root (в тестах) ничего не делает
    """
    if owner is None or not hasattr(os, "chown") or os.geteuid() != 0:
        return
    os.chown(path, owner, owner, follow_symlinks=False)
