"""
Конфигурация связи Notes с Publications
"""

from dataclasses import dataclass
from typing import Self

from services.common.config import optional_url


@dataclass(frozen=True, slots=True)
class NotesConfig:
    """
    Адрес Publications; без него заготовку поста из записи создать нельзя
    """

    publications_url: str = ""

    @classmethod
    def from_env(cls) -> Self:
        """
        Загрузить настройки при старте приложения
        """
        return cls(publications_url=optional_url("PUBLICATIONS_URL"))
