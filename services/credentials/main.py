"""
Сервис хранения учётных данных
"""

from collections.abc import AsyncGenerator, Callable
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from http import HTTPStatus
from typing import Annotated, Final, cast
from uuid import UUID

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Response
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from services.common.constant.enums import Service
from services.common.crud_routes import CrudSchemas, crud_router
from services.common.db.config import database_url
from services.common.db.engine import DatabaseEngine
from services.common.db.errors import integrity_error_response
from services.common.dependencies import state_dependency
from services.common.errors import bad_request_response
from services.common.health import health_router
from services.common.monitoring import install_monitoring
from services.common.responses import error_response, not_found
from services.common.schemas.cursor import InvalidCursor
from services.credentials.access_policy import ServiceAccess
from services.credentials.auth import calling_service, no_store
from services.credentials.cipher import ReloadingCipher, SecretCipher
from services.credentials.contracts import Secrets
from services.credentials.db.env_set_repository import EnvSetRepository
from services.credentials.db.repository import SecretRepository
from services.credentials.env_set_routes import internal as env_set_internal
from services.credentials.env_set_routes import router as env_set_router
from services.credentials.env_set_service import EnvSets, EnvSetService
from services.credentials.schema.secret import (
    CreateSecret,
    ExportedSecret,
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
    app.state.secret_service = SecretService(engine, repository_factory, cipher, access)
    env_set_factory = cast(Callable[[AsyncSession], EnvSets], EnvSetRepository)
    app.state.env_set_service = EnvSetService(engine, env_set_factory, cipher)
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


@router.get("/export")
async def export(service: SecretDependency, response: Response) -> SecretsExport:
    """
    Выгрузить все записи с открытыми значениями в формате файла импорта
    """
    items = await service.export_all()
    no_store(response)
    return SecretsExport(exported_at=datetime.now(UTC), items=[exported(item) for item in items])


@router.post("/import")
async def import_secrets(file: SecretsImport, service: SecretDependency) -> ImportResult:
    """
    Загрузить записи из файла экспорта: создать новые и заменить совпавшие
    """
    counts = await service.import_many(file.items)
    return ImportResult(created=counts.created, updated=counts.updated)


@router.post("/{secret_id}/reveal")
async def reveal(secret_id: UUID, service: SecretDependency, response: Response) -> RevealedSecret:
    """
    Расшифровать значение для копирования пользователем
    """
    try:
        value = await service.reveal(secret_id)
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
app.add_exception_handler(KindValueError, error_response(HTTPStatus.UNPROCESSABLE_ENTITY))
install_monitoring(app, Service.CREDENTIALS)
app.include_router(health_router(Service.CREDENTIALS))
# Наборы env и особые маршруты раньше общего /credentials/{secret_id}, иначе он их перехватит
app.include_router(env_set_router)
app.include_router(router)
app.include_router(
    crud_router(
        PREFIX,
        TAG,
        get_secret_service,
        CrudSchemas(CreateSecret, UpdateSecret, SecretListQuery, ReadSecret, SecretPage),
        SECRET_NOT_FOUND,
        id_name="secret_id",
    )
)
app.include_router(internal)
app.include_router(env_set_internal)
