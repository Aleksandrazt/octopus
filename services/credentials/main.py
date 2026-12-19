"""
Сервис хранения учётных данных
"""

import asyncio
from collections.abc import AsyncGenerator, Callable
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from http import HTTPStatus
from typing import Annotated, Final, cast
from uuid import UUID

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Response
from fastapi.exceptions import RequestValidationError
from pydantic import ValidationError
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from services.common.constant.enums import Service
from services.common.crud_routes import CrudSchemas, crud_router
from services.common.db.config import database_url
from services.common.db.engine import DatabaseEngine
from services.common.db.errors import handle_unavailable_database, integrity_error_response
from services.common.dependencies import state_dependency
from services.common.errors import bad_request_response
from services.common.health import health_router
from services.common.monitoring import install_monitoring
from services.common.responses import error_response, not_found
from services.common.schemas.cursor import InvalidCursor
from services.credentials.access_journal import AccessEvents, AccessJournal, retention_from_env
from services.credentials.access_policy import ServiceAccess
from services.credentials.auth import GatewayCaller, calling_service, gateway_caller, no_store
from services.credentials.cipher import ReloadingCipher, SecretCipher
from services.credentials.contracts import Secrets
from services.credentials.db.access_event_repository import AccessEventRepository
from services.credentials.db.env_set_repository import EnvSetRepository
from services.credentials.db.repository import SecretRepository
from services.credentials.enums import AccessAction
from services.credentials.env_set_routes import internal as env_set_internal
from services.credentials.env_set_routes import router as env_set_router
from services.credentials.env_set_service import EnvSets, EnvSetService
from services.credentials.schema.secret import (
    CreateSecret,
    EncryptedSecretsExport,
    EncryptedSecretsImport,
    ExportedSecret,
    ExportPassphrase,
    ImportResult,
    ReadSecret,
    RevealedSecret,
    SecretGroup,
    SecretListQuery,
    SecretPage,
    SecretsExport,
    SecretsImport,
    ServiceSecret,
    UpdateSecret,
)
from services.credentials.service import (
    AccessDeniedError,
    KindValueError,
    OpenedSecret,
    SecretNotFoundError,
    SecretService,
)
from services.credentials.transfer import TransferFileError, open_export, seal_export

SECRET_NOT_FOUND: Final = "Запись не найдена"
PREFIX: Final = "/credentials"
TAG: Final = "Credentials"
VALUE: Final = "value"


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    """
    Проверить ключи шифрования, собрать сервис и освободить пул соединений
    """
    cipher = ReloadingCipher(SecretCipher.from_env)
    engine = DatabaseEngine(database_url())
    # На экземплярах ORM поля Mapped возвращают значения, описанные в контракте Secrets.
    repository_factory = cast(Callable[[AsyncSession], Secrets], SecretRepository)
    access = app.state.service_access = ServiceAccess.from_env()
    journal_factory = cast(Callable[[AsyncSession], AccessEvents], AccessEventRepository)
    journal = app.state.access_journal = AccessJournal(
        engine, journal_factory, retention_from_env()
    )
    app.state.secret_service = SecretService(engine, repository_factory, cipher, access, journal)
    env_set_factory = cast(Callable[[AsyncSession], EnvSets], EnvSetRepository)
    app.state.env_set_service = EnvSetService(engine, env_set_factory, cipher, journal)
    try:
        yield
    finally:
        await engine.dispose()


get_secret_service = state_dependency("secret_service", SecretService)
SecretDependency = Annotated[SecretService, Depends(get_secret_service)]

router = APIRouter(prefix=PREFIX, tags=[TAG])
internal = APIRouter(prefix="/internal/secrets", tags=["Credentials для сервисов"])


def exported(item: OpenedSecret) -> ExportedSecret:
    """
    Запись файла экспорта: метаданные и открытое значение
    """
    secret = item.secret
    metadata = {
        name: getattr(secret, name) for name in ExportedSecret.model_fields if name != VALUE
    }
    return ExportedSecret.model_validate(metadata | {VALUE: item.value})


@router.get("/groups")
async def groups(service: SecretDependency) -> list[SecretGroup]:
    """
    Перечислить группы и число записей в каждой
    """
    return [SecretGroup(name=name, count=count) for name, count in await service.groups()]


async def export_file(service: SecretService, caller: str, action: AccessAction) -> SecretsExport:
    """
    Файл экспорта всех записей с открытыми значениями
    """
    items = await service.export_all(caller, action)
    return SecretsExport(exported_at=datetime.now(UTC), items=[exported(item) for item in items])


async def import_file(file: SecretsImport, service: SecretService) -> ImportResult:
    """
    Загрузить записи файла экспорта и посчитать созданные и обновлённые
    """
    counts = await service.import_many(file.items)
    return ImportResult(created=counts.created, updated=counts.updated)


@router.get("/export")
async def export(
    service: SecretDependency, caller: GatewayCaller, response: Response
) -> SecretsExport:
    """
    Выгрузить все записи с открытыми значениями в формате файла импорта
    """
    file = await export_file(service, caller, AccessAction.EXPORT)
    no_store(response)
    return file


@router.post("/export/encrypted")
async def export_encrypted(
    body: ExportPassphrase, service: SecretDependency, caller: GatewayCaller, response: Response
) -> EncryptedSecretsExport:
    """
    Выгрузить все записи файлом, зашифрованным паролем пользователя

    scrypt и шифрование идут в потоке, чтобы не держать цикл событий.
    """
    file = await export_file(service, caller, AccessAction.ENCRYPTED_EXPORT)
    data = await asyncio.to_thread(
        seal_export, file.model_dump_json().encode(), body.passphrase.get_secret_value()
    )
    no_store(response)
    return EncryptedSecretsExport(exported_at=file.exported_at, data=data)


@router.post("/import")
async def import_secrets(file: SecretsImport, service: SecretDependency) -> ImportResult:
    """
    Загрузить записи из файла экспорта: создать новые и заменить совпавшие
    """
    return await import_file(file, service)


@router.post("/import/encrypted")
async def import_encrypted(body: EncryptedSecretsImport, service: SecretDependency) -> ImportResult:
    """
    Расшифровать файл экспорта паролем и загрузить его записи

    Ошибки проверки расшифрованного файла возвращаются без входных значений.
    """
    content = await asyncio.to_thread(
        open_export, body.file.data, body.passphrase.get_secret_value()
    )
    try:
        file = SecretsImport.model_validate_json(content)
    except ValidationError as error:
        raise RequestValidationError(error.errors(include_url=False, include_input=False)) from None
    return await import_file(file, service)


@router.post("/{secret_id}/reveal")
async def reveal(
    secret_id: UUID, service: SecretDependency, caller: GatewayCaller, response: Response
) -> RevealedSecret:
    """
    Расшифровать значение для копирования пользователем
    """
    try:
        value = await service.reveal(secret_id, caller)
    except SecretNotFoundError:
        raise not_found(SECRET_NOT_FOUND) from None
    no_store(response)
    return RevealedSecret(value=value)


@internal.get("/{key}")
async def value_for_service(
    key: str,
    service: SecretDependency,
    caller: Annotated[str, Depends(calling_service)],
    response: Response,
) -> ServiceSecret:
    """
    Выдать значение, логин и открытые поля по машинному ключу сервису из списка разрешённых
    """
    try:
        secret = await service.value_for_service(key, caller)
    except SecretNotFoundError:
        raise not_found(SECRET_NOT_FOUND) from None
    except AccessDeniedError:
        raise HTTPException(HTTPStatus.FORBIDDEN, "Сервису не разрешён доступ к записи") from None
    no_store(response)
    return ServiceSecret(value=secret.value, username=secret.username, fields=dict(secret.fields))


app = FastAPI(lifespan=lifespan)
app.add_exception_handler(InvalidCursor, bad_request_response)
app.add_exception_handler(IntegrityError, integrity_error_response)
handle_unavailable_database(app)
app.add_exception_handler(KindValueError, error_response(HTTPStatus.UNPROCESSABLE_ENTITY))
app.add_exception_handler(TransferFileError, error_response(HTTPStatus.UNPROCESSABLE_ENTITY))
install_monitoring(app, Service.CREDENTIALS)
app.include_router(health_router(Service.CREDENTIALS))
# Пользовательские маршруты принимают только Gateway; /internal проверяет токен сам
GATEWAY_ONLY: Final = [Depends(gateway_caller)]
# Наборы env и особые маршруты раньше общего /credentials/{secret_id}, иначе он их перехватит
app.include_router(env_set_router, dependencies=GATEWAY_ONLY)
app.include_router(router, dependencies=GATEWAY_ONLY)
app.include_router(
    crud_router(
        PREFIX,
        TAG,
        get_secret_service,
        CrudSchemas(CreateSecret, UpdateSecret, SecretListQuery, ReadSecret, SecretPage),
        SECRET_NOT_FOUND,
        id_name="secret_id",
    ),
    dependencies=GATEWAY_ONLY,
)
app.include_router(internal)
app.include_router(env_set_internal)
