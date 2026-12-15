"""
Чтение планов проекта
"""

from datetime import UTC, datetime
from pathlib import Path

from services.roadmap.parser import parse_roadmap
from services.roadmap.schema import Roadmap


class RoadmapUnavailable(Exception):
    """
    Документ планов не найден или не читается
    """


class RoadmapService:
    """
    Читает документ при каждом запросе: правка файла видна без перезапуска сервиса
    """

    def __init__(self, path: Path) -> None:
        """
        Запомнить путь к документу
        """
        self._path = path

    def read(self) -> Roadmap:
        """
        Разобрать актуальную версию документа
        """
        try:
            text = self._path.read_text("utf-8")
            modified_at = datetime.fromtimestamp(self._path.stat().st_mtime, UTC)
        except OSError as error:
            raise RoadmapUnavailable(f"Документ планов недоступен: {self._path}") from error
        return parse_roadmap(text, modified_at)
