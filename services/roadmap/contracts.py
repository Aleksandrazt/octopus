"""
Контракты хранения, нужные сценариям Roadmap
"""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Protocol
from uuid import UUID

from pydantic import BaseModel

from services.roadmap.enums import ItemPriority, ItemStatus
from services.roadmap.parser import ParsedStage
from services.roadmap.schema import (
    CreateItem,
    CreatePart,
    CreateSection,
    UpdateItem,
    UpdatePart,
    UpdateSection,
)


class Changed(Protocol):
    """
    Запись с идентификатором и временем последней правки
    """

    id_: UUID
    updated_at: datetime


class PartData(Changed, Protocol):
    """
    Поля части независимо от способа хранения
    """

    title: str


class SectionData(Changed, Protocol):
    """
    Поля раздела независимо от способа хранения
    """

    part_id: UUID
    title: str


class ItemData(Changed, Protocol):
    """
    Поля пункта независимо от способа хранения
    """

    section_id: UUID
    text: str
    status: ItemStatus
    priority: ItemPriority | None


class StageData(Protocol):
    """
    Поля строки карты этапов
    """

    title: str
    status: str
    result: str


class OrderedStore[EntityT, CreateT: BaseModel, UpdateT: BaseModel](Protocol):
    """
    Записи, упорядоченные внутри родителя: новая встаёт последней, position переставляет
    """

    async def all(self) -> Sequence[EntityT]:
        """
        Возвращает все записи по порядку
        """
        ...

    async def get(self, record_id: UUID) -> EntityT | None:
        """
        Читает запись
        """
        ...

    async def create(self, record: CreateT) -> EntityT:
        """
        Создаёт запись в конце родителя
        """
        ...

    async def update(self, record_id: UUID, record: UpdateT) -> EntityT | None:
        """
        Меняет поля и при смене родителя или position переставляет запись
        """
        ...

    async def delete(self, record_id: UUID) -> bool:
        """
        Удаляет запись вместе с вложенными и сообщает, была ли она
        """
        ...


class Parts(OrderedStore[PartData, CreatePart, UpdatePart], Protocol):
    """
    Операции хранения частей
    """

    async def lock_import(self) -> None:
        """
        Не даёт двум переносам из документа идти одновременно до конца транзакции
        """
        ...


Sections = OrderedStore[SectionData, CreateSection, UpdateSection]
Items = OrderedStore[ItemData, CreateItem, UpdateItem]


class Stages(Protocol):
    """
    Операции хранения карты этапов
    """

    async def all(self) -> Sequence[StageData]:
        """
        Возвращает этапы по порядку
        """
        ...

    async def replace(self, stages: Sequence[ParsedStage]) -> None:
        """
        Заменяет карту этапов
        """
        ...


@dataclass(frozen=True, slots=True)
class RoadmapStores:
    """
    Репозитории Roadmap одной транзакции
    """

    parts: Parts
    sections: Sections
    items: Items
    stages: Stages
