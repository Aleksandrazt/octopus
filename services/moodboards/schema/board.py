"""
Контракты API мудбордов
"""

from datetime import date, datetime
from typing import Annotated, Final, cast
from uuid import UUID

from pydantic import MISSING, AwareDatetime, BaseModel, ConfigDict, StringConstraints

from services.common.schemas.schema import BaseObject, FilteredQuery, SortedPagination
from services.common.schemas.sorting import SortField
from services.moodboards.models.board import NOTES_LENGTH, TITLE_LENGTH
from services.moodboards.schema.folder import Position

SEARCH_LENGTH: Final = 200

Title = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=TITLE_LENGTH)
]
Notes = Annotated[str, StringConstraints(max_length=NOTES_LENGTH)]
Search = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=SEARCH_LENGTH)
]


class CreateBoard(BaseModel):
    """
    Поля нового мудборда; картинка приходит в том же запросе отдельным файлом
    """

    title: Title
    notes: Notes = ""
    folder_id: UUID | None = None
    tracker_item_id: UUID | None = None
    made_on: date | None = None


class UpdateBoard(BaseModel):
    """
    Контракт изменения мудборда; пропущенные поля сохраняют значения

    Новая folder_id без position ставит мудборд в конец папки, null убирает из папки.
    """

    title: Title | MISSING = MISSING
    notes: Notes | MISSING = MISSING
    folder_id: UUID | None | MISSING = MISSING
    tracker_item_id: UUID | None | MISSING = MISSING
    made_on: date | None | MISSING = MISSING
    position: Position | MISSING = MISSING


class StoredBoard(CreateBoard):
    """
    Мудборд с местом в папке и метаданными сохранённого файла
    """

    id_: UUID
    position: int
    content_type: str
    size: int
    sha256: str


class BoardFilter(BaseModel):
    """
    Фильтры мудбордов: папка, без папки, позиция трекера и текст
    """

    folder_id: UUID | None = None
    unfiled: bool = False
    tracker_item_id: UUID | None = None
    search: Search | None = None


class BoardSortField(SortField):
    """
    Поля сортировки мудбордов и типы их значений в курсоре
    """

    POSITION = "position", int
    CREATED_AT = "created_at", cast(type, AwareDatetime)
    TITLE = "title", str


class BoardListQuery(BoardFilter, SortedPagination[BoardSortField], FilteredQuery[BoardFilter]):
    """
    Параметры списка мудбордов
    """


class ReadBoard(BaseObject):
    """
    Чтение мудборда
    """

    model_config = ConfigDict(from_attributes=True)

    title: str
    notes: str
    folder_id: UUID | None
    position: int
    tracker_item_id: UUID | None
    made_on: date | None
    content_type: str
    size: int
    created_at: datetime
    updated_at: datetime


class BoardPage(BaseModel):
    """
    Страница мудбордов
    """

    items: list[ReadBoard]
    next_cursor: str | None


class AddedBoard(BaseModel):
    """
    Новый мудборд или уже имеющийся с такой же картинкой
    """

    id: UUID
    duplicate: bool = False
