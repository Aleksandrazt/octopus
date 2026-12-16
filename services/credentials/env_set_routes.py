"""
HTTP-маршруты наборов переменных окружения проектов
"""

from http import HTTPStatus
from typing import Annotated, Final
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Response

from services.common.constant.enums import Service, Status
from services.common.dependencies import state_dependency
from services.common.schemas.response import OperationStatus
from services.common.schemas.schema import CreatedRecord, DeletedRecords
from services.credentials.access_policy import ServiceAccess
from services.credentials.env_set_service import EnvSetNotFoundError, EnvSetService
from services.credentials.schema.env_set import (
    CreateEnvSet,
    EnvSetContent,
    EnvSetList,
    EnvSetListQuery,
    ReadEnvSet,
    ReplaceEnvSetContent,
    ServiceEnvSet,
    UpdateEnvSet,
    WorkerEnvSetQuery,
)

ENV_SET_NOT_FOUND: Final = "Набор env не найден"
BEARER_PREFIX: Final = "Bearer "
NO_STORE: Final = {"Cache-Control": "no-store"}

get_env_sets = state_dependency("env_set_service", EnvSetService)
get_service_access = state_dependency("service_access", ServiceAccess)
EnvSetDependency = Annotated[EnvSetService, Depends(get_env_sets)]

router = APIRouter(prefix="/credentials/env-sets", tags=["Наборы env"])
internal = APIRouter(prefix="/internal/env-sets", tags=["Наборы env для Execution Worker"])


def env_set_not_found() -> HTTPException:
    """
    Формирует ответ об отсутствующем наборе
    """
    return HTTPException(HTTPStatus.NOT_FOUND, ENV_SET_NOT_FOUND)


async def env_set_reader(
    access: Annotated[ServiceAccess, Depends(get_service_access)],
    authorization: Annotated[str, Header()] = "",
) -> Service:
    """
    Пропустить только сервис с доступом к наборам env
    """
    token = (
        authorization.removeprefix(BEARER_PREFIX) if authorization.startswith(BEARER_PREFIX) else ""
    )
    caller = access.identify(token) if token else None
    if caller is None:
        raise HTTPException(
            HTTPStatus.UNAUTHORIZED, "Нужен токен сервиса", {"WWW-Authenticate": "Bearer"}
        )
    if not access.reads_env_sets(caller):
        raise HTTPException(HTTPStatus.FORBIDDEN, "Сервису не разрешён доступ к наборам env")
    return caller


WorkerDependency = Annotated[Service, Depends(env_set_reader)]


@router.get("")
async def list_env_sets(
    query: Annotated[EnvSetListQuery, Query()], service: EnvSetDependency
) -> EnvSetList:
    """
    Перечислить наборы проекта без значений
    """
    return EnvSetList(items=await service.list(query.project_id))


@router.post("", status_code=HTTPStatus.CREATED)
async def create_env_set(record: CreateEnvSet, service: EnvSetDependency) -> CreatedRecord:
    """
    Сохранить набор с зашифрованным содержимым
    """
    return CreatedRecord(id=await service.create(record))


@router.post("/bulk-delete")
async def delete_env_sets(ids: list[UUID], service: EnvSetDependency) -> DeletedRecords:
    """
    Удалить наборы по идентификаторам
    """
    return DeletedRecords(deleted=await service.delete_many(ids))


@router.get("/{env_set_id}")
async def read_env_set(env_set_id: UUID, service: EnvSetDependency) -> ReadEnvSet:
    """
    Прочитать метаданные набора
    """
    try:
        return await service.get(env_set_id)
    except EnvSetNotFoundError:
        raise env_set_not_found() from None


@router.patch("/{env_set_id}")
async def update_env_set(
    env_set_id: UUID, record: UpdateEnvSet, service: EnvSetDependency
) -> OperationStatus:
    """
    Изменить название, путь файла или содержимое набора
    """
    try:
        await service.update(env_set_id, record)
    except EnvSetNotFoundError:
        raise env_set_not_found() from None
    return OperationStatus(status=Status.OK)


@router.post("/{env_set_id}/reveal")
async def reveal_env_set(
    env_set_id: UUID, service: EnvSetDependency, response: Response
) -> EnvSetContent:
    """
    Расшифровать содержимое набора для пользователя
    """
    try:
        content = await service.reveal(env_set_id)
    except EnvSetNotFoundError:
        raise env_set_not_found() from None
    response.headers.update(NO_STORE)
    return EnvSetContent(content=content)


@internal.post("", status_code=HTTPStatus.CREATED)
async def worker_create(
    record: CreateEnvSet, service: EnvSetDependency, _: WorkerDependency
) -> ReadEnvSet:
    """
    Сохранить снимок файла env, присланный Execution Worker, и вернуть метаданные
    """
    return await service.get(await service.create(record))


@internal.get("/{env_set_id}")
async def worker_read(
    env_set_id: UUID,
    query: Annotated[WorkerEnvSetQuery, Query()],
    service: EnvSetDependency,
    _: WorkerDependency,
    response: Response,
) -> ServiceEnvSet | ReadEnvSet:
    """
    Выдать Execution Worker набор проекта: с содержимым или только метаданные
    """
    try:
        if not query.include_content:
            return await service.project_env_set(env_set_id, query.project_id)
        env_set = await service.for_worker(env_set_id, query.project_id)
    except EnvSetNotFoundError:
        raise env_set_not_found() from None
    response.headers.update(NO_STORE)
    return env_set


@internal.put("/{env_set_id}")
async def worker_replace(
    env_set_id: UUID, body: ReplaceEnvSetContent, service: EnvSetDependency, _: WorkerDependency
) -> ReadEnvSet:
    """
    Заменить содержимое набора снимком файла проекта и вернуть метаданные
    """
    try:
        target = body.target if "target" in body.model_fields_set else None
        await service.replace_content(env_set_id, body.project_id, body.content, target)
        return await service.get(env_set_id)
    except EnvSetNotFoundError:
        raise env_set_not_found() from None
