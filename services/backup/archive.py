"""
Состав архива копии: дамп базы, секреты, файлы разделов и опись
"""

import io
import json
import tarfile
from collections.abc import Iterator, Mapping
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import BinaryIO, Final, Protocol, Self

FORMAT_NAME: Final = "conductor-backup"
FORMAT_VERSION: Final = 1
MANIFEST_NAME: Final = "manifest.json"
DATABASE_NAME: Final = "database.dump"
SECRETS_DIR: Final = "secrets"
FILES_DIR: Final = "files"


class ArchiveError(Exception):
    """
    Архив копии неполон или не совпадает со своей описью
    """


@dataclass(frozen=True, slots=True)
class SectionStats:
    """
    Сколько файлов и байт раздела попало в копию
    """

    files: int = 0
    bytes: int = 0

    def add(self, size: int) -> "SectionStats":
        """
        Учесть ещё один файл
        """
        return SectionStats(self.files + 1, self.bytes + size)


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
                raise ArchiveError("Архив не является копией «Дирижёра»")
            if raw.get("version") != FORMAT_VERSION:
                raise ArchiveError(f"Версия формата копии {raw.get('version')} не поддерживается")
            return cls(
                created_at=raw["created_at"],
                database=raw["database"],
                postgres_version=raw["postgres_version"],
                secrets=SectionStats(**raw["secrets"]),
                sections={name: SectionStats(**stats) for name, stats in raw["sections"].items()},
            )
        except (ValueError, KeyError, TypeError, AttributeError) as error:
            raise ArchiveError(f"Опись копии повреждена: {error}") from error


def regular_files(directory: Path) -> Iterator[Path]:
    """
    Обычные файлы каталога рекурсивно, без ссылок и временных файлов вида .имя.tmp
    """
    for path in sorted(directory.rglob("*")):
        if path.is_file() and not path.is_symlink() and not _is_temporary(path):
            yield path


def tree_stats(directory: Path) -> SectionStats:
    """
    Число и объём обычных файлов каталога
    """
    stats = SectionStats()
    for path in regular_files(directory):
        stats = stats.add(path.stat().st_size)
    return stats


def _is_temporary(path: Path) -> bool:
    """
    Временный файл незавершённой записи, как его называют secrets-init и сервисы
    """
    return path.name.startswith(".") and path.name.endswith(".tmp")


class JsonDocument(Protocol):
    """
    Опись, которую можно положить в архив
    """

    def to_json(self) -> bytes:
        """
        Опись в виде JSON
        """


class ArchiveWriter:
    """
    Пишет архив копии потоком tar в любой файловый объект
    """

    def __init__(self, target: BinaryIO) -> None:
        """
        Открыть поток tar поверх target
        """
        self._tar = tarfile.open(fileobj=target, mode="w|", format=tarfile.PAX_FORMAT)

    def add_file(self, name: str, path: Path) -> int:
        """
        Положить файл под именем name и вернуть его размер
        """
        info = self._tar.gettarinfo(str(path), arcname=name)
        info.uid = info.gid = 0
        info.uname = info.gname = ""
        with path.open("rb") as source:
            self._tar.addfile(info, source)
        return info.size

    def add_tree(self, prefix: str, directory: Path) -> SectionStats:
        """
        Положить обычные файлы каталога под префиксом и вернуть их число и объём
        """
        stats = SectionStats()
        for path in regular_files(directory):
            name = f"{prefix}/{path.relative_to(directory).as_posix()}"
            stats = stats.add(self.add_file(name, path))
        return stats

    def add_manifest(self, manifest: JsonDocument) -> None:
        """
        Положить опись последней: в ней итоги по уже записанным разделам
        """
        data = manifest.to_json()
        info = tarfile.TarInfo(MANIFEST_NAME)
        info.size = len(data)
        info.mode = 0o644
        self._tar.addfile(info, io.BytesIO(data))

    def close(self) -> None:
        """
        Записать конец архива tar
        """
        self._tar.close()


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
