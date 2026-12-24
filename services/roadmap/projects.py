"""
Сценарии проектов: список с прогрессом, планы и баги проекта и его части
"""

from collections import defaultdict
from collections.abc import Callable, Iterable
from uuid import UUID

from services.common.db.transactions import Transactions
from services.common.db.unit_of_work import UnitOfWork
from services.common.files import MediaFiles
from services.roadmap.areas import ProjectNotFoundError, project_areas
from services.roadmap.board import (
    OpenPlan,
    Progress,
    ProjectBoard,
    ProjectSummary,
    build_board,
)
from services.roadmap.contracts import AreaData, RoadmapStores, TaskData
from services.roadmap.enums import Area, TaskKind
from services.roadmap.export import render_markdown
from services.roadmap.schema import AreaTitle, ProjectName


def areas_by_project(areas: Iterable[AreaData]) -> defaultdict[UUID, list[AreaData]]:
    """
    Разложить части по проектам, сохранив порядок; у проекта без своих частей — пусто
    """
    grouped: defaultdict[UUID, list[AreaData]] = defaultdict(list)
    for area in areas:
        grouped[area.project_id].append(area)
    return grouped


class ProjectService[Session]:
    """
    Управляет проектами в одной транзакции на сценарий
    """

    def __init__(
        self,
        engine: Transactions[Session],
        stores_factory: Callable[[Session], RoadmapStores],
        files: MediaFiles,
    ) -> None:
        """
        Сохранить движок, фабрику хранилищ и каталог скриншотов
        """
        self._stores = UnitOfWork(engine, stores_factory)
        self._files = files

    async def all(self) -> list[ProjectSummary]:
        """
        Вернуть проекты в порядке создания с частями и прогрессом планов и багов
        """
        async with self._stores() as stores:
            projects = await stores.projects.all()
            areas = await stores.areas.all()
            counts = await stores.tasks.project_counts()
        areas_of = areas_by_project(areas)
        progress = {(row.project_id, row.kind): Progress(row.done, row.total) for row in counts}
        empty = Progress(done=0, total=0)
        return [
            ProjectSummary(
                id_=project.id_,
                name=project.name,
                areas=project_areas(areas_of[project.id_]),
                plans=progress.get((project.id_, TaskKind.PLAN), empty),
                bugs=progress.get((project.id_, TaskKind.BUG), empty),
            )
            for project in projects
        ]

    async def create(self, record: ProjectName) -> UUID:
        """
        Создать проект; «Общее» есть у него сразу
        """
        async with self._stores() as stores:
            return (await stores.projects.create(record)).id_

    async def rename(self, project_id: UUID, record: ProjectName) -> bool:
        """
        Переименовать проект
        """
        async with self._stores() as stores:
            return await stores.projects.update(project_id, record) is not None

    async def delete(self, project_id: UUID) -> bool:
        """
        Удалить проект с записями, частями и файлами скриншотов
        """
        async with self._stores() as stores:
            if not await stores.areas.lock_owner(project_id):
                return False
            # Скриншот, который сейчас добавляют, успеет попасть в список удаляемых файлов
            await stores.tasks.lock_project(project_id)
            images = await stores.images.of_project(project_id)
            await stores.projects.delete_many([project_id])
        await self._files.delete(str(image.id_) for image in images)
        return True

    async def read(self, project_id: UUID) -> ProjectBoard | None:
        """
        Вернуть части и записи проекта по порядку
        """
        async with self._stores() as stores:
            project = await stores.projects.get(project_id)
            if project is None:
                return None
            roadmap = build_board(
                project_areas(await stores.areas.of_project(project_id)),
                await stores.tasks.of_project(project_id),
                await stores.images.of_project(project_id),
            )
        return ProjectBoard(id_=project.id_, name=project.name, roadmap=roadmap)

    async def export(self, project_id: UUID) -> str | None:
        """
        Вернуть планы и баги проекта в Markdown
        """
        board = await self.read(project_id)
        return render_markdown(board.roadmap, board.name) if board else None

    async def open_plans(self) -> list[OpenPlan]:
        """
        Вернуть несделанные пункты планов всех проектов по проектам, частям и важности
        """
        async with self._stores() as stores:
            projects = await stores.projects.all()
            areas = await stores.areas.all()
            tasks = await stores.tasks.open_plans()
        areas_of = areas_by_project(areas)
        tasks_of: defaultdict[UUID | None, list[TaskData]] = defaultdict(list)
        for task in tasks:
            tasks_of[task.project_id].append(task)
        plans: list[OpenPlan] = []
        for project in projects:
            board = build_board(project_areas(areas_of[project.id_]), tasks_of[project.id_])
            titles = {entry.area: entry.title for entry in board.areas}
            plans += [
                OpenPlan(
                    id_=task.id_,
                    project_id=project.id_,
                    project=project.name,
                    area=titles[task.area],
                    text=task.text,
                )
                for task in board.tasks
            ]
        return plans

    async def add_area(self, project_id: UUID, record: AreaTitle) -> UUID:
        """
        Добавить часть в конец списка частей проекта
        """
        async with self._stores() as stores:
            if not await stores.areas.lock_owner(project_id):
                raise ProjectNotFoundError(project_id)
            return (await stores.areas.append(project_id, record.title)).id_

    async def rename_area(self, project_id: UUID, area_id: UUID, record: AreaTitle) -> bool:
        """
        Переименовать часть проекта
        """
        async with self._stores() as stores:
            if not await self._owns(stores, project_id, area_id):
                return False
            return await stores.areas.update(area_id, record) is not None

    async def delete_area(self, project_id: UUID, area_id: UUID) -> bool:
        """
        Удалить часть; её записи переезжают в конец «Общего», чтобы ничего не потерять
        """
        async with self._stores() as stores:
            if not await self._owns(stores, project_id, area_id):
                return False
            await stores.tasks.move_area(project_id, area_id.hex, Area.GENERAL)
            return await stores.areas.delete_many([area_id]) > 0

    @staticmethod
    async def _owns(stores: RoadmapStores, project_id: UUID, area_id: UUID) -> bool:
        """
        Заблокировать проект и сообщить, есть ли у него эта часть
        """
        if not await stores.areas.lock_owner(project_id):
            return False
        return area_id in {area.id_ for area in await stores.areas.of_project(project_id)}
