"""
Контракты API папок мудбордов
"""

from datetime import datetime
from typing import Annotated
from uuid import UUID

from pydantic import MISSING, BaseModel, Field, StringConstraints

from services.common.schemas.schema import BaseObject
from services.moodboards.models.board import FOLDER_DESCRIPTION_LENGTH, FOLDER_TITLE_LENGTH

FolderTitle = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=FOLDER_TITLE_LENGTH)
]
Description = Annotated[str, StringConstraints(max_length=FOLDER_DESCRIPTION_LENGTH)]
Position = Annotated[int, Field(ge=0)]


class CreateFolder(BaseModel):
    """
    Контракт создания папки; новая папка встаёт последней
    """

    title: FolderTitle
    description: Description = ""
    tracker_item_id: UUID | None = None


class UpdateFolder(BaseModel):
    """
    Контракт изменения папки; position переставляет её среди остальных
    """

    title: FolderTitle | MISSING = MISSING
    description: Description | MISSING = MISSING
    tracker_item_id: UUID | None | MISSING = MISSING
    position: Position | MISSING = MISSING


class StoredFolder(CreateFolder):
    """
    Папка с местом в списке папок
    """

    position: int


class ReadFolder(BaseObject):
    """
    Папка в списке: число мудбордов и обложка — первый мудборд папки
    """

    title: str
    description: str
    tracker_item_id: UUID | None
    position: int
    boards: int
    cover_board_id: UUID | None
    created_at: datetime


class FolderList(BaseModel):
    """
    Папки по порядку, всего мудбордов и сколько из них без папки
    """

    total: int
    unfiled: int
    folders: list[ReadFolder]
