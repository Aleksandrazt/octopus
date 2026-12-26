"""
HTTP-модели экспортера: запросы заданий и ответы страницы «Перенос данных»

Внутри сервиса данные идут типизированными dataclass; здесь они переводятся в JSON.
"""

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, Field, SecretStr

from services.common.constant.enums import TaskStatus
from services.exporter.archive import ExportManifest
from services.exporter.conflicts import ConflictPolicy
from services.exporter.files import FileMergeResult
from services.exporter.installer import BuiltInstaller, SourceState
from services.exporter.jobs import Job, JobKind
from services.exporter.library import FileKind, StoredFile
from services.exporter.service import BlockReport, BlockStatus, CreatedExport, ImportReport

BlockNames = Annotated[
    list[Annotated[str, Field(min_length=1, max_length=64)]], Field(max_length=64)
]
ArchiveName = Annotated[str, Field(min_length=1, max_length=200)]


class ExportJobRequest(BaseModel):
    """
    Выгрузить блоки (по умолчанию все установленные) в новый архив
    """

    kind: Literal[JobKind.EXPORT]
    passphrase: SecretStr
    blocks: BlockNames = []


class InspectJobRequest(BaseModel):
    """
    Расшифровать архив и показать опись, ничего не меняя
    """

    kind: Literal[JobKind.INSPECT]
    archive: ArchiveName
    passphrase: SecretStr


class ImportJobRequest(BaseModel):
    """
    Добавить данные архива на стенд; по умолчанию только посчитать, что добавится
    """

    kind: Literal[JobKind.IMPORT]
    archive: ArchiveName
    passphrase: SecretStr
    blocks: BlockNames = []
    dry_run: bool = True
    allow_partial: bool = False
    on_conflict: ConflictPolicy = ConflictPolicy.KEEP


class InstallerJobRequest(BaseModel):
    """
    Собрать установщик, по желанию с архивом данных внутри
    """

    kind: Literal[JobKind.INSTALLER]
    archive: ArchiveName | None = None


JobRequest = Annotated[
    ExportJobRequest | InspectJobRequest | ImportJobRequest | InstallerJobRequest,
    Field(discriminator="kind"),
]


class BlockView(BaseModel):
    """
    Блок сборки и установлен ли он на стенде
    """

    name: str
    installed: bool
    files: bool


class StoredFileView(BaseModel):
    """
    Архив или установщик в каталоге архивов
    """

    name: str
    kind: FileKind
    size: int
    modified: datetime

    @classmethod
    def of(cls, stored: StoredFile) -> "StoredFileView":
        """
        Ответ по описанию файла
        """
        return cls(name=stored.name, kind=stored.kind, size=stored.size, modified=stored.modified)


class SourceView(BaseModel):
    """
    Можно ли собрать установщик и из какого коммита
    """

    available: bool
    commit: str | None = None
    changes: list[str] = []
    error: str | None = None

    @classmethod
    def of(cls, state: SourceState) -> "SourceView":
        """
        Ответ по состоянию репозитория
        """
        return cls(available=True, commit=state.commit, changes=list(state.changes))


class ManifestBlockView(BaseModel):
    """
    Блок в описи архива
    """

    name: str
    revision: str | None
    tables: int
    rows: int
    files: int | None


class ManifestView(BaseModel):
    """
    Опись архива
    """

    created_at: str
    postgres_version: str
    blocks: list[ManifestBlockView]

    @classmethod
    def of(cls, manifest: ExportManifest) -> "ManifestView":
        """
        Ответ по описи
        """
        return cls(
            created_at=manifest.created_at,
            postgres_version=manifest.postgres_version,
            blocks=[
                ManifestBlockView(
                    name=name,
                    revision=block.revision,
                    tables=len(block.tables),
                    rows=block.rows,
                    files=block.files.files if block.files else None,
                )
                for name, block in manifest.blocks.items()
            ],
        )


class TableResultView(BaseModel):
    """
    Сколько строк таблицы было в архиве и сколько добавлено
    """

    name: str
    offered: int
    inserted: int
    skipped: int
    matched: int
    ambiguous: int
    updated: int
    kept: int


class FileMergeView(BaseModel):
    """
    Итог слияния файлов раздела
    """

    copied: int
    identical: int
    conflicts: list[str]
    replaced: int

    @classmethod
    def of(cls, result: FileMergeResult) -> "FileMergeView":
        """
        Ответ по итогу слияния
        """
        return cls(
            copied=result.copied,
            identical=result.identical,
            conflicts=list(result.conflicts),
            replaced=result.replaced,
        )


class BlockReportView(BaseModel):
    """
    Итог импорта блока
    """

    name: str
    status: BlockStatus
    reasons: list[str]
    warnings: list[str]
    tables: list[TableResultView]
    files: FileMergeView | None

    @classmethod
    def of(cls, block: BlockReport) -> "BlockReportView":
        """
        Ответ по итогу блока
        """
        return cls(
            name=block.name,
            status=block.status,
            reasons=list(block.reasons),
            warnings=list(block.warnings),
            tables=[
                TableResultView(
                    name=name,
                    offered=counts.offered,
                    inserted=counts.inserted,
                    skipped=counts.skipped,
                    matched=counts.matched,
                    ambiguous=counts.ambiguous,
                    updated=counts.updated,
                    kept=counts.kept,
                )
                for name, counts in block.tables.items()
            ],
            files=FileMergeView.of(block.files) if block.files else None,
        )


class ImportReportView(BaseModel):
    """
    Итог импорта архива
    """

    dry_run: bool
    manifest: ManifestView
    blocks: list[BlockReportView]
    restart: list[str]

    @classmethod
    def of(cls, report: ImportReport) -> "ImportReportView":
        """
        Ответ по итогу импорта
        """
        return cls(
            dry_run=report.dry_run,
            manifest=ManifestView.of(report.manifest),
            blocks=[BlockReportView.of(block) for block in report.blocks],
            restart=list(report.restart),
        )


class InstallerView(BaseModel):
    """
    Собранный установщик
    """

    name: str
    commit: str
    changes: list[str]
    data: str | None

    @classmethod
    def of(cls, built: BuiltInstaller) -> "InstallerView":
        """
        Ответ по собранному установщику
        """
        return cls(
            name=built.path.name, commit=built.commit, changes=list(built.changes), data=built.data
        )


class JobView(BaseModel):
    """
    Задание и его итог; заполнено поле итога, соответствующее виду задания
    """

    id: UUID
    kind: JobKind
    title: str
    status: TaskStatus
    created_at: datetime
    started_at: datetime | None
    finished_at: datetime | None
    error: str | None
    archive: str | None = None
    manifest: ManifestView | None = None
    report: ImportReportView | None = None
    installer: InstallerView | None = None

    @classmethod
    def of(cls, job: Job) -> "JobView":
        """
        Ответ по заданию с итогом его вида
        """
        view = cls(
            id=job.id,
            kind=job.kind,
            title=job.title,
            status=job.status,
            created_at=job.created_at,
            started_at=job.started_at,
            finished_at=job.finished_at,
            error=job.error,
        )
        match job.result:
            case CreatedExport(path=path, manifest=manifest):
                view.archive = path.name
                view.manifest = ManifestView.of(manifest)
            case ExportManifest() as manifest:
                view.manifest = ManifestView.of(manifest)
            case ImportReport() as report:
                view.report = ImportReportView.of(report)
            case BuiltInstaller() as built:
                view.installer = InstallerView.of(built)
        return view
