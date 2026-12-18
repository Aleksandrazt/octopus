"""
Части архива, общие для копии стенда и архива экспорта: поток tar и учёт файлов разделов
"""

import io
import tarfile
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import BinaryIO, Final, Protocol

MANIFEST_NAME: Final = "manifest.json"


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
