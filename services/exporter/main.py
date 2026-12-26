"""
HTTP-сервис экспортера для раздела «Перенос данных»

Открыт только внутри сети стенда, снаружи доступен через Gateway. Сервис работает
с правами администратора базы и пишет ключи в том secrets, поэтому всё, что меняет
стенд (импорт), идёт отдельным заданием и по умолчанию только считает изменения.
"""

from collections.abc import AsyncGenerator, Callable
from contextlib import asynccontextmanager
from dataclasses import dataclass
from datetime import UTC, datetime
from http import HTTPStatus
from pathlib import Path
from typing import Annotated, Final
from uuid import UUID

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.responses import FileResponse

from services.common.backup_format.passphrase import WeakPassphraseError
from services.common.constant.enums import Service
from services.common.dependencies import state_dependency
from services.common.health import health_router
from services.common.monitoring import install_monitoring
from services.exporter.config import ExporterSettings
from services.exporter.database import ExchangeError, PostgresExchange
from services.exporter.installer import GitRepository, InstallerBuilder, InstallerError
from services.exporter.jobs import Job, JobBusyError, JobKind, JobNotFoundError, JobRunner
from services.exporter.library import (
    ExportLibrary,
    FileBusyError,
    FileKind,
    NoSpaceError,
    StoredFileNotFoundError,
    UploadRejectedError,
    UploadTooLargeError,
    file_kind,
)
from services.exporter.schema import (
    BlockView,
    ExportJobRequest,
    ImportJobRequest,
    InspectJobRequest,
    InstallerJobRequest,
    JobRequest,
    JobView,
    SourceView,
    StoredFileView,
)
from services.exporter.service import SERVICE_ERRORS, ExportService

MEDIA_TYPES: Final[dict[FileKind, str]] = {
    FileKind.ARCHIVE: "application/octet-stream",
    FileKind.INSTALLER: "application/zip",
}
NO_REPOSITORY: Final = "Репозиторий не подключён к сервису exporter: установщик не собрать"
JOB_ERRORS: Final = (*SERVICE_ERRORS, InstallerError, StoredFileNotFoundError)


@dataclass(frozen=True, slots=True)
class ExporterComponents:
    """
    Сценарии, каталог файлов, задания и сборщик установщика, собранные при запуске
    """

    service: ExportService
    library: ExportLibrary
    runner: JobRunner
    builder: InstallerBuilder | None


def components_from_env() -> ExporterComponents:
    """
    Собрать компоненты из окружения контейнера
    """
    settings = ExporterSettings.from_env()
    storage = settings.archive_storage()
    clock = lambda: datetime.now(UTC)  # noqa: E731
    repository = settings.repository_dir
    runner = JobRunner(JOB_ERRORS)
    return ExporterComponents(
        service=ExportService(settings, PostgresExchange(settings.admin), storage, clock=clock),
        library=ExportLibrary(
            storage, clock, lambda: runner.busy, max_upload_bytes=settings.max_upload_bytes
        ),
        runner=runner,
        builder=(
            InstallerBuilder(GitRepository(repository), settings.export_dir, clock)
            if repository is not None
            else None
        ),
    )


# Чужой файл — 422, слишком большой архив — 413, нехватка места — 507
UPLOAD_STATUSES: Final[dict[type[UploadRejectedError], HTTPStatus]] = {
    UploadTooLargeError: HTTPStatus.REQUEST_ENTITY_TOO_LARGE,
    NoSpaceError: HTTPStatus.INSUFFICIENT_STORAGE,
}

get_components = state_dependency("exporter", ExporterComponents)
Components = Annotated[ExporterComponents, Depends(get_components)]

router = APIRouter(prefix="/exporter", tags=["Exporter"])


@router.get("/blocks")
def list_blocks(components: Components) -> list[BlockView]:
    """
    Блоки сборки и установлены ли они на стенде
    """
    try:
        installed = set(components.service.installed_blocks())
    except ExchangeError as error:
        raise HTTPException(HTTPStatus.SERVICE_UNAVAILABLE, str(error)) from error
    return [
        BlockView(name=name, installed=name in installed, files=spec.files is not None)
        for name, spec in components.service.blocks.items()
    ]


@router.get("/files")
def list_files(components: Components) -> list[StoredFileView]:
    """
    Архивы и установщики, сначала новые
    """
    return [StoredFileView.of(stored) for stored in components.library.files()]


@router.post("/files", status_code=HTTPStatus.CREATED)
async def upload_file(
    request: Request,
    components: Components,
    name: Annotated[str, Query(min_length=1, max_length=255)],
) -> StoredFileView:
    """
    Загрузить архив с другого стенда; тело запроса — сам файл без multipart
    """
    try:
        stored = await components.library.save_upload(Path(name).name, request.stream())
    except UploadRejectedError as error:
        status = UPLOAD_STATUSES.get(type(error), HTTPStatus.UNPROCESSABLE_ENTITY)
        raise HTTPException(status, str(error)) from error
    return StoredFileView.of(stored)


@router.get("/files/{name}")
def download_file(name: str, components: Components) -> FileResponse:
    """
    Скачать архив или установщик
    """
    path = _stored_path(components, name)
    kind = file_kind(path.name) or FileKind.ARCHIVE
    return FileResponse(path, media_type=MEDIA_TYPES[kind], filename=path.name)


@router.delete("/files/{name}", status_code=HTTPStatus.NO_CONTENT)
def delete_file(name: str, components: Components) -> Response:
    """
    Удалить архив или установщик
    """
    try:
        components.library.delete(name)
    except StoredFileNotFoundError as error:
        raise HTTPException(HTTPStatus.NOT_FOUND, str(error)) from error
    except FileBusyError as error:
        raise HTTPException(HTTPStatus.CONFLICT, str(error)) from error
    return Response(status_code=HTTPStatus.NO_CONTENT)


@router.get("/installer")
def installer_source(components: Components) -> SourceView:
    """
    Из какого коммита соберётся установщик и что в него не попадёт
    """
    if components.builder is None:
        return SourceView(available=False, error=NO_REPOSITORY)
    try:
        return SourceView.of(components.builder.status())
    except InstallerError as error:
        return SourceView(available=False, error=str(error))


@router.post("/jobs", status_code=HTTPStatus.ACCEPTED)
def create_job(request: JobRequest, components: Components) -> JobView:
    """
    Поставить задание; пока оно идёт, другое не принимается
    """
    submit = SUBMITTERS[type(request)]
    try:
        return JobView.of(submit(request, components))
    except JobBusyError as error:
        raise HTTPException(HTTPStatus.CONFLICT, str(error)) from error


@router.get("/jobs")
def list_jobs(components: Components) -> list[JobView]:
    """
    Последние задания, сначала новые
    """
    return [JobView.of(job) for job in components.runner.jobs()]


@router.get("/jobs/{job_id}")
def read_job(job_id: UUID, components: Components) -> JobView:
    """
    Состояние и итог задания
    """
    try:
        return JobView.of(components.runner.get(job_id))
    except JobNotFoundError as error:
        raise HTTPException(HTTPStatus.NOT_FOUND, str(error)) from error


def _submit_export(request: ExportJobRequest, components: ExporterComponents) -> Job:
    """
    Выгрузка в новый архив
    """
    passphrase = request.passphrase.get_secret_value()
    try:
        components.service.check_passphrase(passphrase)
    except WeakPassphraseError as error:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, str(error)) from error
    blocks = list(request.blocks)
    title = f"Выгрузка: {', '.join(blocks)}" if blocks else "Выгрузка всех блоков"
    return components.runner.submit(
        JobKind.EXPORT, title, lambda: components.service.export(passphrase, blocks)
    )


def _submit_inspect(request: InspectJobRequest, components: ExporterComponents) -> Job:
    """
    Проверка архива
    """
    name = _stored_path(components, request.archive, FileKind.ARCHIVE).name
    passphrase = request.passphrase.get_secret_value()
    return components.runner.submit(
        JobKind.INSPECT, f"Проверка {name}", lambda: components.service.inspect(name, passphrase)
    )


def _submit_import(request: ImportJobRequest, components: ExporterComponents) -> Job:
    """
    Импорт архива или подсчёт того, что он добавит
    """
    name = _stored_path(components, request.archive, FileKind.ARCHIVE).name
    passphrase = request.passphrase.get_secret_value()
    blocks = list(request.blocks)
    title = f"{'Что добавит' if request.dry_run else 'Импорт'} {name}"
    return components.runner.submit(
        JobKind.IMPORT,
        title,
        lambda: components.service.import_archive(
            name,
            passphrase,
            blocks,
            dry_run=request.dry_run,
            allow_partial=request.allow_partial,
            on_conflict=request.on_conflict,
        ),
    )


def _submit_installer(request: InstallerJobRequest, components: ExporterComponents) -> Job:
    """
    Сборка установщика; незакоммиченные изменения не мешают, а перечисляются в итоге
    """
    builder = components.builder
    if builder is None:
        raise HTTPException(HTTPStatus.SERVICE_UNAVAILABLE, NO_REPOSITORY)
    data = _stored_path(components, request.archive, FileKind.ARCHIVE) if request.archive else None
    title = f"Установщик с данными {data.name}" if data else "Установщик без данных"
    return components.runner.submit(
        JobKind.INSTALLER, title, lambda: builder.build(data_archive=data, allow_dirty=True)
    )


SUBMITTERS: Final[dict[type, Callable[..., Job]]] = {
    ExportJobRequest: _submit_export,
    InspectJobRequest: _submit_inspect,
    ImportJobRequest: _submit_import,
    InstallerJobRequest: _submit_installer,
}


def _stored_path(components: ExporterComponents, name: str, kind: FileKind | None = None) -> Path:
    """
    Путь файла каталога архивов или ответ 404
    """
    try:
        return components.library.path(name, kind)
    except StoredFileNotFoundError as error:
        raise HTTPException(HTTPStatus.NOT_FOUND, str(error)) from error


def create_app(factory: Callable[[], ExporterComponents] = components_from_env) -> FastAPI:
    """
    Собрать приложение; тесты подставляют свои компоненты
    """

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
        """
        Собрать компоненты при запуске и дождаться текущего задания при остановке
        """
        components = app.state.exporter = factory()
        components.library.remove_stale()
        try:
            yield
        finally:
            components.runner.shutdown()

    app = FastAPI(lifespan=lifespan)
    install_monitoring(app, Service.EXPORTER)
    app.include_router(health_router(Service.EXPORTER))
    app.include_router(router)
    return app


app = create_app()
