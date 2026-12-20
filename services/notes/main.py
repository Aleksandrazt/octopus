"""
Сервис заметок, идей и личных долгосрочных планов
"""

from collections.abc import AsyncGenerator, Callable
from contextlib import AsyncExitStack, asynccontextmanager
from http import HTTPStatus
from typing import Annotated, Final, cast
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from services.common.achievements.board import AchievementBoard
from services.common.achievements.routes import achievements_router, provide_board
from services.common.constant.enums import Service
from services.common.crud_routes import CrudSchemas, crud_router
from services.common.db.config import database_url
from services.common.db.engine import DatabaseEngine
from services.common.db.errors import handle_unavailable_database, integrity_error_response
from services.common.dependencies import state_dependency
from services.common.errors import bad_request_response
from services.common.health import health_router
from services.common.monitoring import install_monitoring
from services.common.publications.client import PUBLICATIONS_HTTP_TIMEOUT, HttpPublications
from services.common.publications.contracts import PublicationsUnavailableError
from services.common.responses import not_found, ok
from services.common.schemas.cursor import InvalidCursor
from services.common.schemas.response import OperationStatus
from services.common.schemas.schema import CreatedRecord
from services.common.schemas.tags import TagUsage
from services.notes.achievements import ACHIEVEMENTS
from services.notes.config import NotesConfig
from services.notes.contracts import Folders, Notes, Steps
from services.notes.db.achievement_metrics import METRICS as ACHIEVEMENT_METRICS
from services.notes.db.repository import FolderRepository, NoteRepository, StepRepository
from services.notes.publication_sync import NoteNotFoundError, PostDrafter
from services.notes.schema.folder import CreateFolder, FolderUsage, InboxUsage, UpdateFolder
from services.notes.schema.note import (
    CreateNote,
    CreateStep,
    DayPlanNote,
    DayPlanPicks,
    DayPlanStep,
    ForgottenPublications,
    NoteListQuery,
    NotePage,
    NotesFeatures,
    ReadNote,
    UpdateNote,
    UpdateStep,
)
from services.notes.service import FolderService, NoteService, PlanPicks, StepService

NOTE_NOT_FOUND: Final = "Запись не найдена"
STEP_NOT_FOUND: Final = "Шаг не найден"
FOLDER_NOT_FOUND: Final = "Папка не найдена"
PUBLICATIONS_DISABLED: Final = "Публикации не подключены к заметкам"
PUBLICATIONS_UNAVAILABLE: Final = "Публикации сейчас недоступны, попробуй позже"
ITEMS_PREFIX: Final = "/notes/items"
TAG: Final = "Notes"


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    """
    Собрать сервисы записей, шагов, папок и заготовок постов и освободить соединения
    при остановке
    """
    engine = DatabaseEngine(database_url())
    provide_board(app, AchievementBoard(engine, ACHIEVEMENTS, ACHIEVEMENT_METRICS))
    # На экземплярах ORM поля Mapped возвращают значения, описанные в контрактах хранения
    app.state.note_service = NoteService(
        engine, cast(Callable[[AsyncSession], Notes], NoteRepository)
    )
    app.state.step_service = StepService(
        engine, cast(Callable[[AsyncSession], Steps], StepRepository)
    )
    app.state.folder_service = FolderService(
        engine, cast(Callable[[AsyncSession], Folders], FolderRepository)
    )
    app.state.post_drafter = None
    config = NotesConfig.from_env()
    async with AsyncExitStack() as stack:
        if config.publications_url:
            http = await stack.enter_async_context(
                httpx.AsyncClient(timeout=PUBLICATIONS_HTTP_TIMEOUT)
            )
            app.state.post_drafter = PostDrafter(
                engine,
                cast(Callable[[AsyncSession], Notes], NoteRepository),
                HttpPublications(http, config.publications_url),
            )
        try:
            yield
        finally:
            await engine.dispose()


def get_post_drafter(request: Request) -> PostDrafter | None:
    """
    Заготовки постов, если Publications подключён
    """
    return request.app.state.post_drafter


get_note_service = state_dependency("note_service", NoteService)
NoteServiceDependency = Annotated[NoteService, Depends(get_note_service)]
StepServiceDependency = Annotated[
    StepService, Depends(state_dependency("step_service", StepService))
]
FolderServiceDependency = Annotated[
    FolderService, Depends(state_dependency("folder_service", FolderService))
]
PostDrafterDependency = Annotated[PostDrafter | None, Depends(get_post_drafter)]

items = APIRouter(prefix=ITEMS_PREFIX, tags=[TAG])
steps = APIRouter(prefix="/notes/steps", tags=[TAG])
folders = APIRouter(prefix="/notes/folders", tags=[TAG])
overview = APIRouter(prefix="/notes", tags=[TAG])


def day_plan_picks(picks: PlanPicks) -> DayPlanPicks:
    """
    Отмеченные для плана дня записи и шаги в ответе API
    """
    return DayPlanPicks(
        notes=[DayPlanNote(id_=note.id_, kind=note.kind, title=note.title) for note in picks.notes],
        steps=[
            DayPlanStep(
                id_=step.id_, note_id=step.note_id, text=step.text, note_title=step.note_title
            )
            for step in picks.steps
        ],
    )


@overview.get("/tags")
async def tags(service: NoteServiceDependency) -> list[TagUsage]:
    """
    Получить теги записей без архива: частые первыми
    """
    return [TagUsage(name=name, count=count) for name, count in await service.tags()]


@overview.get("/features")
async def features(drafter: PostDrafterDependency) -> NotesFeatures:
    """
    Сообщить, подключены ли публикации: от этого зависит кнопка заготовки поста
    """
    return NotesFeatures(publications=drafter is not None)


def require_drafter(drafter: PostDrafter | None) -> PostDrafter:
    """
    Вернуть заготовки постов или отказать, если Publications не подключён
    """
    if drafter is None:
        raise HTTPException(HTTPStatus.SERVICE_UNAVAILABLE, PUBLICATIONS_DISABLED)
    return drafter


def publications_unavailable() -> HTTPException:
    """
    Ответ о временной недоступности Publications
    """
    return HTTPException(HTTPStatus.SERVICE_UNAVAILABLE, PUBLICATIONS_UNAVAILABLE)


@overview.post("/publication-links/sync")
async def sync_publication_links(drafter: PostDrafterDependency) -> ForgottenPublications:
    """
    Убрать ссылки на удалённые заготовки: после этого заготовку можно создать снова
    """
    try:
        cleared = await require_drafter(drafter).forget_deleted()
    except PublicationsUnavailableError:
        raise publications_unavailable() from None
    return ForgottenPublications(cleared=cleared)


@overview.get("/inbox")
async def inbox_usage(service: NoteServiceDependency) -> InboxUsage:
    """
    Получить число записей без архива во «Входящих», то есть без папки
    """
    return InboxUsage(count=await service.inbox_count())


@overview.get("/day-plan")
async def day_plan(service: NoteServiceDependency) -> DayPlanPicks:
    """
    Получить записи и несделанные шаги, отмеченные «в план дня», для подсказок Planner

    Архив и завершённые цели не предлагаются.
    """
    return day_plan_picks(await service.day_plan())


@items.post("/{note_id}/publication-draft", status_code=HTTPStatus.CREATED)
async def create_post_draft(note_id: UUID, drafter: PostDrafterDependency) -> CreatedRecord:
    """
    Создать заготовку поста из записи: заголовок, текст и план из шагов;
    повторный вызов вернёт ту же заготовку
    """
    try:
        publication_id = await require_drafter(drafter).draft(note_id)
    except NoteNotFoundError:
        raise not_found(NOTE_NOT_FOUND) from None
    except PublicationsUnavailableError:
        raise publications_unavailable() from None
    return CreatedRecord(id=publication_id)


@items.post("/{note_id}/steps", status_code=HTTPStatus.CREATED)
async def add_step(
    note_id: UUID, record: CreateStep, service: StepServiceDependency
) -> CreatedRecord:
    """
    Добавить шаг в конец записи
    """
    step_id = await service.add(note_id, record)
    if step_id is None:
        raise not_found(NOTE_NOT_FOUND)
    return CreatedRecord(id=step_id)


@steps.patch("/{step_id}")
async def update_step(
    step_id: UUID, record: UpdateStep, service: StepServiceDependency
) -> OperationStatus:
    """
    Изменить шаг: текст, «сделано», отметку для плана дня или место среди шагов
    """
    if not await service.update(step_id, record):
        raise not_found(STEP_NOT_FOUND)
    return ok()


@steps.delete("/{step_id}")
async def delete_step(step_id: UUID, service: StepServiceDependency) -> OperationStatus:
    """
    Удалить шаг
    """
    if not await service.delete(step_id):
        raise not_found(STEP_NOT_FOUND)
    return ok()


@folders.get("")
async def folder_usage(service: FolderServiceDependency) -> list[FolderUsage]:
    """
    Получить папки по алфавиту с числом записей без архива
    """
    return [
        FolderUsage(id_=folder_id, name=name, count=count)
        for folder_id, name, count in await service.usage()
    ]


@folders.post("", status_code=HTTPStatus.CREATED)
async def create_folder(record: CreateFolder, service: FolderServiceDependency) -> CreatedRecord:
    """
    Создать папку; имя уникально без учёта регистра
    """
    return CreatedRecord(id=await service.create(record))


@folders.patch("/{folder_id}")
async def rename_folder(
    folder_id: UUID, record: UpdateFolder, service: FolderServiceDependency
) -> OperationStatus:
    """
    Переименовать папку
    """
    if not await service.update(folder_id, record):
        raise not_found(FOLDER_NOT_FOUND)
    return ok()


@folders.delete("/{folder_id}")
async def delete_folder(folder_id: UUID, service: FolderServiceDependency) -> OperationStatus:
    """
    Удалить папку; её записи переходят во «Входящие»
    """
    if not await service.delete(folder_id):
        raise not_found(FOLDER_NOT_FOUND)
    return ok()


app = FastAPI(lifespan=lifespan)
app.add_exception_handler(InvalidCursor, bad_request_response)
app.add_exception_handler(IntegrityError, integrity_error_response)
handle_unavailable_database(app)
install_monitoring(app, Service.NOTES)
app.include_router(health_router(Service.NOTES))
app.include_router(achievements_router())
app.include_router(overview)
app.include_router(items)
app.include_router(
    crud_router(
        ITEMS_PREFIX,
        TAG,
        get_note_service,
        CrudSchemas(CreateNote, UpdateNote, NoteListQuery, ReadNote, NotePage),
        NOTE_NOT_FOUND,
        id_name="note_id",
    )
)
app.include_router(steps)
app.include_router(folders)
