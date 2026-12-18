"""
Проверки схем, курсора и сервиса проектов
"""

from contextlib import asynccontextmanager
from datetime import UTC, datetime
from unittest.mock import AsyncMock, Mock
from uuid import uuid4

import pytest
from pydantic import ValidationError
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from services.common.db.repository import Repository
from services.common.schemas.cursor import InvalidCursor, PageCursor, encode_cursor
from services.common.schemas.page import PageKey
from services.common.schemas.sorting import SortSpec
from services.development.models.project import Project
from services.development.schema.project import (
    CreateProject,
    ProjectFilter,
    ProjectListQuery,
    ProjectSortField,
    ReadProject,
    UpdateProject,
)
from services.development.service import ProjectService


@pytest.fixture
def project():
    """
    Вернуть проект для проверки курсора и сценариев сервиса
    """
    now = datetime.now(UTC)
    return ReadProject(
        id_=uuid4(),
        name="Проект",
        local_path="/work",
        default_branch="main",
        created_at=now,
        updated_at=now,
    )


@pytest.mark.parametrize("path", ["/work", r"C:\work", r"\\server\share\work"])
def test_create_project_paths(path):
    """
    Проверить абсолютные пути и значения по умолчанию при создании
    """
    record = CreateProject(name=" Проект ", local_path=path)
    assert record.name == "Проект"
    assert record.local_path == path
    assert record.default_branch == "main"


@pytest.mark.parametrize(
    "payload",
    [{"name": None}, {"local_path": None}, {"default_branch": None}, {"local_path": "relative"}],
)
def test_patch_rejects_invalid_values(payload):
    """
    Отклонить null и относительный путь для обязательных полей
    """
    with pytest.raises(ValidationError):
        UpdateProject(**payload)
    assert UpdateProject(description=None).model_dump(exclude_unset=True) == {"description": None}


@pytest.mark.parametrize("field", [None, "name", "created_at"])
def test_cursor_roundtrip(project, field):
    """
    Восстановить UUID и типизированное значение курсора
    """
    sort = SortSpec[ProjectSortField](field=field, direction="desc") if field else None
    assert PageCursor.decode(PageCursor.encode(project, sort), sort) == PageKey(
        project.id_, getattr(project, field) if field else None
    )


def test_cursor_rejects_bad_payloads(project):
    """
    Отклонить повреждённое значение и курсор другой сортировки
    """
    ascending = SortSpec[ProjectSortField](field=ProjectSortField.CREATED_AT)
    descending = SortSpec[ProjectSortField](field=ProjectSortField.CREATED_AT, direction="desc")
    with pytest.raises(InvalidCursor, match="Некорректный курсор"):
        PageCursor.decode("broken!", ascending)
    with pytest.raises(InvalidCursor, match="не соответствует"):
        PageCursor.decode(PageCursor.encode(project, ascending), descending)
    for invalid in ("not a datetime", "2026-11-23T12:00:00"):
        cursor = PageCursor.of(project, ascending).model_copy(update={"value": invalid})
        with pytest.raises(InvalidCursor, match="Некорректный курсор"):
            PageCursor.decode(encode_cursor(cursor), ascending)
    by_name = SortSpec[ProjectSortField](field=ProjectSortField.NAME)
    cursor = PageCursor.of(project, by_name).model_copy(update={"value": "broken\x00name"})
    with pytest.raises(InvalidCursor, match="Некорректный курсор"):
        PageCursor.decode(encode_cursor(cursor), by_name)


def test_project_query_splits_filters_and_sort():
    """
    Параметры списка проектов дают общие фильтры и сортировку без полей пагинации
    """
    query = ProjectListQuery(name="Проект", bitrix_group_id=7, sort_by="name", limit=5)
    assert query.filters() == ProjectFilter(name="Проект", bitrix_group_id=7)
    assert query.sort() == SortSpec[ProjectSortField](field=ProjectSortField.NAME)
    assert ProjectListQuery().sort() is None


def test_repository_requires_one_primary_key():
    """
    Отклонить модель с составным ключом для курсорного репозитория
    """

    class Base(DeclarativeBase):
        """
        Локальный реестр тестовой модели
        """

    class CompositeRecord(Base):
        """
        Модель с двумя колонками первичного ключа
        """

        __tablename__ = "test_composite"
        first: Mapped[int] = mapped_column(primary_key=True)
        second: Mapped[int] = mapped_column(primary_key=True)

    class CompositeRepository(Repository):
        """
        Репозиторий тестовой модели
        """

        table = CompositeRecord

    with pytest.raises(ValueError, match="одной колонкой"):
        CompositeRepository(Mock())


@pytest.mark.anyio
async def test_repository_default_filter_hook():
    """
    Базовый репозиторий допускает выборку без собственных правил фильтрации
    """

    class UnfilteredRepository(Repository):
        """
        Репозиторий без переопределения фильтра
        """

        table = Project

    session = Mock(scalars=AsyncMock(return_value=[]))
    assert await UnfilteredRepository(session).fetch_page(filters=ProjectFilter()) == []
    assert session.scalars.await_args.args[0].whereclause is None


@pytest.mark.anyio
async def test_project_service_with_injected_repository(project):
    """
    Проверить сценарии сервиса с подменённым репозиторием внутри транзакции
    """
    session = object()

    @asynccontextmanager
    async def transaction():
        """
        Предоставить сессию для проверки фабрики репозитория
        """
        yield session

    repository = Mock()
    repository.create = AsyncMock(return_value=project)
    repository.get = AsyncMock(side_effect=[project, None])
    repository.update = AsyncMock(side_effect=[project, None])
    repository.delete_many = AsyncMock(return_value=1)
    repository.page = AsyncMock(return_value=[project])
    factory = Mock(return_value=repository)
    service = ProjectService(Mock(transaction=transaction), factory)
    record = CreateProject(name=project.name, local_path=project.local_path)
    patch = UpdateProject(default_branch="develop")
    assert await service.create(record) == project.id_
    assert await service.get(project.id_) == project
    assert await service.get(project.id_) is None
    assert await service.update(project.id_, patch)
    assert not await service.update(project.id_, patch)
    assert await service.delete_many([project.id_]) == 1
    query = ProjectListQuery(limit=1)
    page = await service.fetch_page(
        filters=query.filters(), sort=query.sort(), cursor=query.cursor, limit=query.limit
    )
    assert page.items == [project]
    assert page.next_cursor is None
    repository.create.assert_awaited_once_with(record)
    repository.delete_many.assert_awaited_once_with([project.id_])
    assert repository.page.await_args.kwargs["limit"] == 2
    assert all(call.args == (session,) for call in factory.call_args_list)
