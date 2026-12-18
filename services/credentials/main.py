"""
Сервис хранения учётных данных
"""

from collections.abc import AsyncGenerator, Callable
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from http import HTTPStatus
from typing import Annotated, Final, cast
from uuid import UUID

from fastapi import APIRouter, Depends, FastAPI, Header, HTTPException, Query, Response
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from services.common.constant.enums import Service, Status
from services.common.db.config import database_url
from services.common.db.engine import DatabaseEngine
from services.common.db.errors import integrity_error_response
from services.common.dependencies import state_dependency
from services.common.errors import bad_request_response
from services.common.health import health_router
from services.common.monitoring import install_monitoring
from services.common.schemas.cursor import InvalidCursor
from services.common.schemas.response import OperationStatus
from services.common.schemas.schema import CreatedRecord, DeletedRecords
from services.credentials.access_policy import ServiceAccess
from services.credentials.cipher import ReloadingCipher, SecretCipher
from services.credentials.contracts import Secrets
from services.credentials.db.env_set_repository import EnvSetRepository
from services.credentials.db.repository import SecretRepository
from services.credentials.env_set_routes import internal as env_set_internal
from services.credentials.env_set_routes import router as env_set_router
from services.credentials.env_set_service import EnvSets, EnvSetService
from services.credentials.schema.secret import (
    CreateSecret,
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
    SecretNotFoundError,
    SecretService,
)

SECRET_NOT_FOUND: Final = "Запись не найдена"
BEARER_PREFIX: Final = "Bearer "
NO_STORE: Final = {"Cache-Control": "no-store"}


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

router = APIRouter(prefix="/credentials", tags=["Credentials"])
internal = APIRouter(prefix="/internal/secrets", tags=["Credentials для сервисов"])


def secret_not_found() -> HTTPException:
    """
    Формирует ответ об отсутствующей записи
    """
    return HTTPException(HTTPStatus.NOT_FOUND, SECRET_NOT_FOUND)


async def calling_service(
    service: SecretDependency, authorization: Annotated[str, Header()] = ""
) -> Service:
    """
    Определить сервис-потребитель по токену из заголовка Authorization
    """
    token = (
        authorization.removeprefix(BEARER_PREFIX) if authorization.startswith(BEARER_PREFIX) else ""
    )
    caller = service.identify(token) if token else None
    if caller is None:
        raise HTTPException(
            HTTPStatus.UNAUTHORIZED, "Нужен токен сервиса", {"WWW-Authenticate": "Bearer"}
        )
    return caller


@router.post("", status_code=HTTPStatus.CREATED)
async def create(record: CreateSecret, service: SecretDependency) -> CreatedRecord:
    """
    Сохранить запись с зашифрованным значением
    """
    return CreatedRecord(id=await service.create(record))


@router.get("")
async def get_list(
    query: Annotated[SecretListQuery, Query()], service: SecretDependency
) -> SecretPage:
    """
    Найти записи без раскрытия значений
    """
    page = await service.fetch_page(
        filters=query.filters(), sort=query.sort(), cursor=query.cursor, limit=query.limit
    )
    return SecretPage(
        items=[ReadSecret.model_validate(item) for item in page.items],
        next_cursor=page.next_cursor,
    )


@router.get("/groups")
async def groups(service: SecretDependency) -> list[SecretGroup]:
    """
    Перечислить группы и число записей в каждой
    """
    return await service.groups()


@router.get("/export")
async def export(service: SecretDependency, response: Response) -> SecretsExport:
    """
    Выгрузить все записи с открытыми значениями в формате файла импорта
    """
    items = await service.export_all()
    response.headers.update(NO_STORE)
    return SecretsExport(exported_at=datetime.now(UTC), items=items)


@router.post("/import")
async def import_secrets(file: SecretsImport, service: SecretDependency) -> ImportResult:
    """
    Загрузить записи из файла экспорта: создать новые и заменить совпавшие
    """
    return await service.import_many(file.items)


@router.post("/bulk-delete")
async def delete_many(ids: list[UUID], service: SecretDependency) -> DeletedRecords:
    """
    Удалить записи по идентификаторам
    """
    return DeletedRecords(deleted=await service.delete_many(ids))


@router.get("/{secret_id}")
async def read(secret_id: UUID, service: SecretDependency) -> ReadSecret:
    """
    Прочитать метаданные записи
    """
    secret = await service.get(secret_id)
    if secret is None:
        raise secret_not_found()
    return ReadSecret.model_validate(secret)


@router.patch("/{secret_id}")
async def update(
    secret_id: UUID, record: UpdateSecret, service: SecretDependency
) -> OperationStatus:
    """
    Изменить метаданные или заменить значение
    """
    try:
        updated = await service.update(secret_id, record)
    except KindValueError as exc:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, str(exc)) from None
    if not updated:
        raise secret_not_found()
    return OperationStatus(status=Status.OK)


@router.post("/{secret_id}/reveal")
async def reveal(secret_id: UUID, service: SecretDependency, response: Response) -> RevealedSecret:
    """
    Расшифровать значение для копирования пользователем
    """
    try:
        value = await service.reveal(secret_id)
    except SecretNotFoundError:
        raise secret_not_found() from None
    response.headers.update(NO_STORE)
    return RevealedSecret(value=value)


@internal.get("/{key}")
async def value_for_service(
    key: str,
    service: SecretDependency,
    caller: Annotated[Service, Depends(calling_service)],
    response: Response,
) -> ServiceSecret:
    """
    Выдать значение, логин и открытые поля по машинному ключу сервису из списка разрешённых
    """
    try:
        secret = await service.value_for_service(key, caller)
    except SecretNotFoundError:
        raise secret_not_found() from None
    except AccessDeniedError:
        raise HTTPException(HTTPStatus.FORBIDDEN, "Сервису не разрешён доступ к записи") from None
    response.headers.update(NO_STORE)
    return secret


app = FastAPI(lifespan=lifespan)
app.add_exception_handler(InvalidCursor, bad_request_response)
app.add_exception_handler(IntegrityError, integrity_error_response)
install_monitoring(app, Service.CREDENTIALS)
app.include_router(health_router(Service.CREDENTIALS))
# Наборы env раньше общего маршрута /credentials/{secret_id}, иначе он перехватит env-sets
app.include_router(env_set_router)
app.include_router(router)
app.include_router(internal)
app.include_router(env_set_internal)
