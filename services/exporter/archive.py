"""
Состав архива экспорта: строки таблиц и файлы блоков и опись

Внутри зашифрованного потока лежит tar:

    blocks/<блок>/tables/<таблица>.csv   строки таблицы, COPY CSV с заголовком
    blocks/<блок>/files/...              файлы раздела блока
    blocks/<блок>/secrets/<файл>         секреты, без которых данные блока не прочитать
    manifest.json                        опись, последний элемент
"""

import json
import re
import tarfile
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import BinaryIO, Final, Self

from services.backup.archive import SectionStats, tree_stats

FORMAT_NAME: Final = "conductor-export"
FORMAT_VERSION: Final = 1
MANIFEST_NAME: Final = "manifest.json"
BLOCKS_DIR: Final = "blocks"
TABLES_DIR: Final = "tables"
FILES_DIR: Final = "files"
SECRETS_DIR: Final = "secrets"
TABLE_SUFFIX: Final = ".csv"
# Имена блоков, таблиц и колонок попадают в пути архива и в SQL, поэтому из чужого
# архива принимаются только обычные идентификаторы
IDENTIFIER: Final = re.compile(r"^[a-z_][a-z0-9_]{0,62}$")


class ExportArchiveError(Exception):
    """
    Архив экспорта неполон, повреждён или не совпадает с описью
    """


@dataclass(frozen=True, slots=True)
class TableEntry:
    """
    Колонки и число строк таблицы в архиве
    """

    columns: tuple[str, ...]
    rows: int


@dataclass(frozen=True, slots=True)
class BlockEntry:
    """
    Что из блока попало в архив и в какой версии схемы
    """

    schema: str
    revision: str | None
    tables: dict[str, TableEntry] = field(default_factory=dict)
    files: SectionStats | None = None
    secrets: tuple[str, ...] = ()

    @property
    def rows(self) -> int:
        """
        Сколько строк всех таблиц блока в архиве
        """
        return sum(table.rows for table in self.tables.values())


@dataclass(frozen=True, slots=True)
class ExportManifest:
    """
    Опись архива экспорта
    """

    created_at: str
    postgres_version: str
    blocks: dict[str, BlockEntry] = field(default_factory=dict)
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
        Прочитать опись, проверить формат, версию и имена
        """
        try:
            raw = json.loads(data)
            if raw.get("format") != FORMAT_NAME:
                raise ExportArchiveError("Файл не является архивом экспорта «Дирижёра»")
            if raw.get("version") != FORMAT_VERSION:
                raise ExportArchiveError(
                    f"Версия формата архива {raw.get('version')} не поддерживается"
                )
            return cls(
                created_at=raw["created_at"],
                postgres_version=raw["postgres_version"],
                blocks={_identifier(name): _block(block) for name, block in raw["blocks"].items()},
            )
        except (ValueError, KeyError, TypeError, AttributeError) as error:
            raise ExportArchiveError(f"Опись архива повреждена: {error}") from error


def _block(raw: dict) -> BlockEntry:
    """
    Описание блока из JSON
    """
    files = raw.get("files")
    return BlockEntry(
        schema=_identifier(raw["schema"]),
        revision=raw.get("revision"),
        tables={
            _identifier(name): TableEntry(
                columns=tuple(_identifier(column) for column in table["columns"]),
                rows=int(table["rows"]),
            )
            for name, table in raw["tables"].items()
        },
        files=SectionStats(**files) if files is not None else None,
        secrets=tuple(_identifier(name) for name in raw.get("secrets", ())),
    )


def _identifier(value: str) -> str:
    """
    Проверить, что имя из описи — обычный идентификатор
    """
    if not isinstance(value, str) or not IDENTIFIER.fullmatch(value):
        raise ExportArchiveError(f"Недопустимое имя в описи архива: {value!r}")
    return value


@dataclass(frozen=True, slots=True)
class BlockLayout:
    """
    Пути частей блока внутри архива или распакованного каталога
    """

    root: Path

    @classmethod
    def of(cls, base: Path, block: str) -> Self:
        """
        Каталог блока под общим корнем
        """
        return cls(base / BLOCKS_DIR / block)

    def table(self, name: str) -> Path:
        """
        Файл строк таблицы
        """
        return self.root / TABLES_DIR / f"{name}{TABLE_SUFFIX}"

    @property
    def files(self) -> Path:
        """
        Каталог файлов раздела
        """
        return self.root / FILES_DIR

    @property
    def secrets(self) -> Path:
        """
        Каталог секретов блока
        """
        return self.root / SECRETS_DIR


@dataclass(frozen=True, slots=True)
class StagedExport:
    """
    Распакованный и проверенный архив во временном каталоге
    """

    root: Path
    manifest: ExportManifest

    def layout(self, block: str) -> BlockLayout:
        """
        Части блока в распакованном архиве
        """
        return BlockLayout.of(self.root, block)


def extract_export(source: BinaryIO, staging: Path) -> StagedExport:
    """
    Распаковать архив в пустой каталог и сверить содержимое с описью

    Фильтр data не пропускает абсолютные пути, выход за каталог, ссылки и устройства.
    """
    try:
        with tarfile.open(fileobj=source, mode="r|") as tar:
            tar.extractall(staging, filter="data")
    except tarfile.TarError as error:
        raise ExportArchiveError(f"Архив повреждён: {error}") from error
    manifest_path = staging / MANIFEST_NAME
    if not manifest_path.is_file():
        raise ExportArchiveError("В архиве нет описи manifest.json")
    staged = StagedExport(staging, ExportManifest.from_json(manifest_path.read_bytes()))
    _check_contents(staged)
    return staged


def _check_contents(staged: StagedExport) -> None:
    """
    Убедиться, что в архиве ровно то, что перечислено в описи
    """
    unexpected = sorted(
        path.name for path in staged.root.iterdir() if path.name not in {MANIFEST_NAME, BLOCKS_DIR}
    )
    blocks_root = staged.root / BLOCKS_DIR
    present = {path.name for path in blocks_root.iterdir()} if blocks_root.is_dir() else set()
    unexpected += sorted(present - staged.manifest.blocks.keys())
    if unexpected:
        raise ExportArchiveError(f"В архиве есть части не из описи: {', '.join(unexpected)}")
    for name, block in staged.manifest.blocks.items():
        _check_block(name, block, staged.layout(name))


def _check_block(name: str, block: BlockEntry, layout: BlockLayout) -> None:
    """
    Сверить таблицы, файлы и секреты блока с описью
    """
    missing = [table for table in block.tables if not layout.table(table).is_file()]
    missing += [secret for secret in block.secrets if not (layout.secrets / secret).is_file()]
    if missing:
        raise ExportArchiveError(f"Блок {name}: в архиве нет {', '.join(missing)}")
    expected_files = block.files or SectionStats()
    actual_files = tree_stats(layout.files)
    if actual_files != expected_files:
        raise ExportArchiveError(
            f"Блок {name}: в описи {expected_files.files} файлов и {expected_files.bytes} байт, "
            f"в архиве {actual_files.files} и {actual_files.bytes}"
        )
