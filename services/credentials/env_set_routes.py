"""
HTTP-маршруты наборов переменных окружения проектов
"""

from http import HTTPStatus
from typing import Annotated, Final
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Response

from services.common.dependencies import state_dependency
from services.common.responses import not_found, ok
from services.common.schemas.response import OperationStatus
from services.common.schemas.schema import CreatedRecord, DeletedRecords
from services.credentials.access_journal import AccessJournal, AccessRecord
from services.credentials.access_policy import ServiceAccess
from services.credentials.auth import GatewayCaller, calling_service, get_service_access, no_store
from services.credentials.enums import AccessAction, AccessOutcome
from services.credentials.env_set_service import (
    EnvSetData,
    EnvSetNotFoundError,
    EnvSetService,
    OpenedEnvSet,
)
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

get_env_sets = state_dependency("env_set_service", EnvSetService)
get_access_journal = state_dependency("access_journal", AccessJournal)
EnvSetDependency = Annotated[EnvSetService, Depends(get_env_sets)]

router = APIRouter(prefix="/credentials/env-sets", tags=["Наборы env"])
internal = APIRouter(prefix="/internal/env-sets", tags=["Наборы env для Execution Worker"])


def env_set_not_found() -> HTTPException:
    """
    Формирует ответ об отсутствующем наборе
    """
    return not_found(ENV_SET_NOT_FOUND)


async def env_set_reader(
    access: Annotated[ServiceAccess, Depends(get_service_access)],
    journal: Annotated[AccessJournal, Depends(get_access_journal)],
    caller: Annotated[str, Depends(calling_service)],
) -> str:
    """
    Пропустить только сервис с доступом к наборам env; отказ записать в журнал выдачи
    """
    if not access.reads_env_sets(caller):
        await journal.record(AccessRecord(AccessAction.ENV_SET_ISSUE, AccessOutcome.DENIED, caller))
        raise HTTPException(HTTPStatus.FORBIDDEN, "Сервису не разрешён доступ к наборам env")
    return caller


def env_set_response(env_set: EnvSetData) -> ReadEnvSet:
    """
    Метаданные набора в ответе API
    """
    return ReadEnvSet.model_validate(env_set)


def service_env_set(opened: OpenedEnvSet) -> ServiceEnvSet:
    """
    Набор с содержимым в ответе Execution Worker
    """
    return ServiceEnvSet(**env_set_response(opened.env_set).model_dump(), content=opened.content)


WorkerDependency = Annotated[str, Depends(env_set_reader)]


@router.get("")
async def list_env_sets(
    query: Annotated[EnvSetListQuery, Query()], service: EnvSetDependency
) -> EnvSetList:
    """
    Перечислить наборы проекта без значений
    """
    return EnvSetList(
        items=[env_set_response(item) for item in await service.list(query.project_id)]
    )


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
        return env_set_response(await service.get(env_set_id))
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
    return ok()


@router.post("/{env_set_id}/reveal")
async def reveal_env_set(
    env_set_id: UUID, service: EnvSetDependency, caller: GatewayCaller, response: Response
) -> EnvSetContent:
    """
    Расшифровать содержимое набора для пользователя
    """
    try:
        content = await service.reveal(env_set_id, caller)
    except EnvSetNotFoundError:
        raise env_set_not_found() from None
    no_store(response)
    return EnvSetContent(content=content)


@internal.post("", status_code=HTTPStatus.CREATED)
async def worker_create(
    record: CreateEnvSet, service: EnvSetDependency, _: WorkerDependency
) -> ReadEnvSet:
    """
    Сохранить снимок файла env, присланный Execution Worker, и вернуть метаданные
    """
    return env_set_response(await service.get(await service.create(record)))


@internal.get("/{env_set_id}")
async def worker_read(
    env_set_id: UUID,
    query: Annotated[WorkerEnvSetQuery, Query()],
    service: EnvSetDependency,
    caller: WorkerDependency,
    response: Response,
) -> ServiceEnvSet | ReadEnvSet:
    """
    Выдать Execution Worker набор проекта: с содержимым или только метаданные
    """
    try:
        if not query.include_content:
            return env_set_response(await service.project_env_set(env_set_id, query.project_id))
        opened = await service.for_worker(env_set_id, query.project_id, caller)
    except EnvSetNotFoundError:
        raise env_set_not_found() from None
    no_store(response)
    return service_env_set(opened)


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
        return env_set_response(await service.get(env_set_id))
    except EnvSetNotFoundError:
        raise env_set_not_found() from None
