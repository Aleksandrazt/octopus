"""
Состав архива копии: дамп базы, секреты, файлы разделов и опись
"""

import json
import re
import tarfile
from collections.abc import Mapping
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import BinaryIO, Final, Self

from services.common.backup_format.archive import MANIFEST_NAME, SectionStats, tree_stats

FORMAT_NAME: Final = "octopus-backup"
FORMAT_VERSION: Final = 1
DATABASE_NAME: Final = "database.dump"
SECRETS_DIR: Final = "secrets"
FILES_DIR: Final = "files"
# Имя раздела — имя каталога тома; точки и разделители пути не допускаются
SECTION_NAME: Final = re.compile(r"[a-z0-9_-]+")


class ArchiveError(Exception):
    """
    Архив копии неполон или не совпадает со своей описью
    """


@dataclass(frozen=True, slots=True)
class Manifest:
    """
    Опись копии: когда и из какой базы сделана и что в ней лежит
    """

    created_at: str
    database: str
    postgres_version: str
    secrets: SectionStats
    sections: dict[str, SectionStats] = field(default_factory=dict)
    format: str = FORMAT_NAME
    version: int = FORMAT_VERSION

    def to_json(self) -> bytes:
        """
        Опись в виде JSON для архива
        """
        return json.dumps(asdict(self), ensure_ascii=False, indent=2).encode("utf-8")

    @classmethod
    def from_json(cls, data: bytes) -> Self:
        """
        Прочитать опись и проверить формат и версию
        """
        try:
            raw = json.loads(data)
            if raw.get("format") != FORMAT_NAME:
                raise ArchiveError("Архив не является копией «Осьминога»")
            if raw.get("version") != FORMAT_VERSION:
                raise ArchiveError(f"Версия формата копии {raw.get('version')} не поддерживается")
            sections = {name: SectionStats(**stats) for name, stats in raw["sections"].items()}
            _check_section_names(sections)
            return cls(
                created_at=raw["created_at"],
                database=raw["database"],
                postgres_version=raw["postgres_version"],
                secrets=SectionStats(**raw["secrets"]),
                sections=sections,
            )
        except (ValueError, KeyError, TypeError, AttributeError) as error:
            raise ArchiveError(f"Опись копии повреждена: {error}") from error


def _check_section_names(sections: Mapping[str, SectionStats]) -> None:
    """
    Отклонить опись с именем раздела, которое выводит за каталог томов
    """
    invalid = sorted(name for name in sections if not SECTION_NAME.fullmatch(name))
    if invalid:
        raise ArchiveError(f"Недопустимые имена разделов в описи: {', '.join(map(repr, invalid))}")


@dataclass(frozen=True, slots=True)
class StagedBackup:
    """
    Распакованная копия во временном каталоге
    """

    root: Path
    manifest: Manifest

    @property
    def database_dump(self) -> Path:
        """
        Дамп базы в формате pg_dump --format=custom
        """
        return self.root / DATABASE_NAME

    @property
    def secrets(self) -> Path:
        """
        Каталог файлов тома secrets
        """
        return self.root / SECRETS_DIR

    def section(self, name: str) -> Path:
        """
        Каталог файлов раздела
        """
        return self.root / FILES_DIR / name


def extract(source: BinaryIO, staging: Path) -> StagedBackup:
    """
    Распаковать архив в пустой каталог и сверить содержимое с описью

    Фильтр data не пропускает абсолютные пути, выход за каталог, ссылки и
    устройства, поэтому чужой архив не запишет ничего вне staging.
    """
    try:
        with tarfile.open(fileobj=source, mode="r|") as tar:
            tar.extractall(staging, filter="data")
    except tarfile.TarError as error:
        raise ArchiveError(f"Архив копии повреждён: {error}") from error
    manifest_path = staging / MANIFEST_NAME
    if not manifest_path.is_file():
        raise ArchiveError("В архиве нет описи manifest.json")
    staged = StagedBackup(staging, Manifest.from_json(manifest_path.read_bytes()))
    _check_contents(staged)
    return staged


def _check_contents(staged: StagedBackup) -> None:
    """
    Убедиться, что в архиве ровно то, что перечислено в описи
    """
    if not staged.database_dump.is_file():
        raise ArchiveError("В архиве нет дампа базы")
    expected: Mapping[str, SectionStats] = {
        SECRETS_DIR: staged.manifest.secrets,
        **{f"{FILES_DIR}/{name}": stats for name, stats in staged.manifest.sections.items()},
    }
    for relative, stats in expected.items():
        actual = tree_stats(staged.root / relative)
        if actual != stats:
            raise ArchiveError(
                f"{relative}: в описи {stats.files} файлов и {stats.bytes} байт, "
                f"в архиве {actual.files} и {actual.bytes}"
            )
    files_root = staged.root / FILES_DIR
    unknown = sorted(
        path.name
        for path in (files_root.iterdir() if files_root.is_dir() else ())
        if path.name not in staged.manifest.sections
    )
    if unknown:
        raise ArchiveError(f"В архиве есть разделы не из описи: {', '.join(unknown)}")
