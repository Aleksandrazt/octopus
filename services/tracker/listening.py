"""
Закладка аудиокниги: последний прослушанный файл и тот, с которого слушать дальше
"""

from collections.abc import Sequence
from datetime import datetime
from typing import Protocol

from services.tracker.enums import MediaKind, TitleKind


class Listenable(Protocol):
    """
    Файл позиции глазами закладки
    """

    @property
    def kind(self) -> MediaKind:
        """
        Вид файла
        """
        ...

    @property
    def season(self) -> int | None:
        """
        Том
        """
        ...

    @property
    def episode(self) -> int | None:
        """
        Глава
        """
        ...

    @property
    def listened_at(self) -> datetime | None:
        """
        Когда файл отметили последним прослушанным
        """
        ...


def listened_index[MediaT: Listenable](
    files: Sequence[MediaT], season: int | None, progress: int | None
) -> int | None:
    """
    Место последнего прослушанного файла или None, если закладки нет

    Закладка действует, пока указывает на ту же главу, что и прогресс позиции. Когда
    прогресс поменяли вручную или книгу начали заново, верить нужно прогрессу. Том,
    не указанный у файла или у позиции, расхождением не считается.
    """
    marked = [index for index, file in enumerate(files) if file.listened_at is not None]
    if not marked or progress is None:
        return None
    last = max(marked, key=lambda index: files[index].listened_at or datetime.min)
    file = files[last]
    same_volume = season is None or file.season is None or file.season == season
    return last if file.episode == progress and same_volume else None


def _is_after(file: Listenable, season: int | None, progress: int) -> bool:
    """
    Глава файла идёт после отмеченной; без тома у файла или прогресса сравниваются главы
    """
    if season is not None and file.season is not None and file.season != season:
        return file.season > season
    return file.episode is not None and file.episode > progress


def _first_numbered[MediaT: Listenable](files: Sequence[MediaT]) -> MediaT | None:
    """
    Первый файл с номером главы
    """
    return next((file for file in files if file.episode is not None), None)


def bookmark[MediaT: Listenable](
    kind: TitleKind, media: Sequence[MediaT], season: int | None, progress: int | None
) -> tuple[MediaT | None, MediaT | None]:
    """
    Последний прослушанный файл аудиокниги и следующий за ним

    media идёт в порядке прослушивания. Без закладки следующий файл — первый из главы
    после отмеченного прогресса, а без прогресса — самый первый. Файл без номера главы
    отметить нельзя, поэтому следующим он не бывает.
    """
    if kind is not TitleKind.AUDIOBOOK:
        return None, None
    files = [file for file in media if file.kind is MediaKind.AUDIO]
    index = listened_index(files, season, progress)
    if index is not None:
        return files[index], _first_numbered(files[index + 1 :])
    if progress is None:
        return None, _first_numbered(files)
    return None, next((file for file in files if _is_after(file, season, progress)), None)
