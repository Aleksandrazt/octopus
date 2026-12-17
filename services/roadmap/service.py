"""
Сценарии планов проекта: просмотр, правка, перенос из документа и выгрузка
"""

from collections.abc import Callable
from pathlib import Path
from typing import Final
from uuid import UUID

from pydantic import BaseModel, ValidationError

from services.common.db.transactions import Transactions
from services.common.db.unit_of_work import UnitOfWork
from services.roadmap.contracts import OrderedStore, RoadmapStores
from services.roadmap.export import render_markdown
from services.roadmap.limits import STAGE_FIELD_LENGTH
from services.roadmap.parser import ParsedRoadmap, ParsedStage, parse_roadmap
from services.roadmap.schema import (
    CreateItem,
    CreatePart,
    CreateSection,
    ImportResult,
    Roadmap,
    UpdateItem,
    UpdatePart,
    UpdateSection,
)
from services.roadmap.view import build_roadmap

# Сколько символов записи показать в сообщении о том, что она не переносится
QUOTE_LENGTH: Final = 60


class RoadmapUnavailable(Exception):
    """
    Документ планов для переноса не найден или не читается
    """


class DocumentInvalid(Exception):
    """
    Запись документа не подходит под ограничения планов, например слишком длинная
    """


class ParentNotFound(Exception):
    """
    Часть или раздел, куда кладут запись, не найдены
    """


class RoadmapService[Session]:
    """
    Управляет частями, разделами и пунктами плана в одной транзакции на сценарий
    """

    def __init__(
        self,
        engine: Transactions[Session],
        stores_factory: Callable[[Session], RoadmapStores],
        document: Path,
    ) -> None:
        """
        Сохранить движок, фабрику репозиториев и путь к документу для переноса
        """
        self._stores = UnitOfWork(engine, stores_factory)
        self._document = document

    async def read(self) -> Roadmap:
        """
        Вернуть все планы по порядку
        """
        async with self._stores() as stores:
            return build_roadmap(
                await stores.parts.all(),
                await stores.sections.all(),
                await stores.items.all(),
                await stores.stages.all(),
            )

    async def export(self) -> str:
        """
        Вернуть планы в формате Markdown для docs/progress.md
        """
        return render_markdown(await self.read())

    async def import_document(self) -> ImportResult:
        """
        Перенести планы из документа в пустое хранилище; уже заполненное не меняется

        Повторный или одновременный вызов безопасен: перенос идёт под блокировкой и
        только пока частей нет.
        """
        document = self._parse_document()
        async with self._stores() as stores:
            await stores.parts.lock_import()
            if await stores.parts.all():
                return ImportResult(imported=False, parts=0, sections=0, items=0)
            return await self._fill(stores, document)

    def _parse_document(self) -> ParsedRoadmap:
        """
        Прочитать и разобрать документ планов
        """
        try:
            text = self._document.read_text("utf-8")
        except OSError as error:
            raise RoadmapUnavailable(f"Документ планов недоступен: {self._document}") from error
        return parse_roadmap(text)

    @staticmethod
    async def _fill(stores: RoadmapStores, document: ParsedRoadmap) -> ImportResult:
        """
        Записать части, разделы, пункты и этапы документа по порядку

        Запись, не прошедшая проверку, останавливает перенос, и транзакция откатывается.
        """
        sections = items = 0
        for parsed_part in document.parts:
            record = _checked(parsed_part.title, CreatePart, title=parsed_part.title)
            part = await stores.parts.create(record)
            for parsed_section in parsed_part.sections:
                section = await stores.sections.create(
                    _checked(
                        parsed_section.title,
                        CreateSection,
                        part_id=part.id_,
                        title=parsed_section.title,
                    )
                )
                sections += 1
                for item in parsed_section.items:
                    await stores.items.create(
                        _checked(
                            item.text,
                            CreateItem,
                            section_id=section.id_,
                            text=item.text,
                            status=item.status,
                            priority=item.priority,
                        )
                    )
                    items += 1
        await stores.stages.replace([_checked_stage(stage) for stage in document.stages])
        return ImportResult(
            imported=True, parts=len(document.parts), sections=sections, items=items
        )

    async def create_part(self, record: CreatePart) -> UUID:
        """
        Добавить часть последней
        """
        async with self._stores() as stores:
            return (await stores.parts.create(record)).id_

    async def update_part(self, part_id: UUID, record: UpdatePart) -> bool:
        """
        Переименовать или переставить часть
        """
        async with self._stores() as stores:
            return await stores.parts.update(part_id, record) is not None

    async def delete_part(self, part_id: UUID) -> bool:
        """
        Удалить часть со всеми разделами и пунктами
        """
        async with self._stores() as stores:
            return await stores.parts.delete(part_id)

    async def create_section(self, record: CreateSection) -> UUID:
        """
        Добавить раздел последним в существующую часть
        """
        async with self._stores() as stores:
            await _require(stores.parts, record.part_id, "Часть не найдена")
            return (await stores.sections.create(record)).id_

    async def update_section(self, section_id: UUID, record: UpdateSection) -> bool:
        """
        Переименовать, переставить или перенести раздел в другую часть
        """
        async with self._stores() as stores:
            await _require_new_parent(stores.parts, record, "part_id", "Часть не найдена")
            return await stores.sections.update(section_id, record) is not None

    async def delete_section(self, section_id: UUID) -> bool:
        """
        Удалить раздел с пунктами
        """
        async with self._stores() as stores:
            return await stores.sections.delete(section_id)

    async def create_item(self, record: CreateItem) -> UUID:
        """
        Добавить пункт последним в существующий раздел
        """
        async with self._stores() as stores:
            await _require(stores.sections, record.section_id, "Раздел не найден")
            return (await stores.items.create(record)).id_

    async def update_item(self, item_id: UUID, record: UpdateItem) -> bool:
        """
        Изменить пункт, его состояние и приоритет, переставить или перенести в другой раздел
        """
        async with self._stores() as stores:
            await _require_new_parent(stores.sections, record, "section_id", "Раздел не найден")
            return await stores.items.update(item_id, record) is not None

    async def delete_item(self, item_id: UUID) -> bool:
        """
        Удалить пункт
        """
        async with self._stores() as stores:
            return await stores.items.delete(item_id)


def _quote(text: str) -> str:
    """
    Начало записи для сообщения об ошибке
    """
    return text if len(text) <= QUOTE_LENGTH else f"{text[:QUOTE_LENGTH]}…"


def _checked[RecordT: BaseModel](source: str, contract: type[RecordT], **fields: object) -> RecordT:
    """
    Проверить запись документа контрактом API и назвать её, если она не подходит
    """
    try:
        return contract.model_validate(fields)
    except ValidationError as error:
        reason = error.errors()[0]["msg"]
        raise DocumentInvalid(f"Запись «{_quote(source)}» не переносится: {reason}") from error


def _checked_stage(stage: ParsedStage) -> ParsedStage:
    """
    Проверить, что название и статус этапа помещаются в таблицу
    """
    for value in (stage.title, stage.status):
        if len(value) > STAGE_FIELD_LENGTH:
            raise DocumentInvalid(
                f"Этап «{_quote(value)}» не переносится: длиннее {STAGE_FIELD_LENGTH} символов"
            )
    return stage


async def _require(store: OrderedStore, record_id: UUID, message: str) -> None:
    """
    Убедиться, что родитель существует
    """
    if await store.get(record_id) is None:
        raise ParentNotFound(message)


async def _require_new_parent(
    store: OrderedStore, record: BaseModel, field: str, message: str
) -> None:
    """
    Проверить родителя, если запрос переносит запись
    """
    if field in record.model_fields_set:
        await _require(store, getattr(record, field), message)
