"""
Описание ачивки раздела и проверка каталога ачивок сервиса
"""

from collections import Counter
from collections.abc import Collection, Sequence
from dataclasses import dataclass


class AchievementCatalogError(ValueError):
    """
    Каталог ачивок сервиса собран с ошибкой: повтор кода, неизвестная метрика или цель
    """


@dataclass(frozen=True, slots=True)
class Achievement:
    """
    Ачивка раздела: открывается, когда метрика сервиса достигает цели

    code — постоянный ключ ачивки внутри сервиса: по нему Achievements узнаёт уже
    открытую ачивку, поэтому код не меняют после выпуска.
    """

    code: str
    title: str
    description: str
    icon: str
    metric: str
    goal: int = 1


def check_catalog(achievements: Sequence[Achievement], metrics: Collection[str]) -> None:
    """
    Убедиться, что коды уникальны, цели положительны, а метрики объявлены
    """
    counts = Counter(achievement.code for achievement in achievements)
    if repeated := sorted(code for code, count in counts.items() if count > 1):
        raise AchievementCatalogError(f"Повторяются коды ачивок: {', '.join(repeated)}")
    if unknown := sorted({a.metric for a in achievements} - set(metrics)):
        raise AchievementCatalogError(f"Нет метрик ачивок: {', '.join(unknown)}")
    if wrong := sorted(a.code for a in achievements if a.goal < 1):
        raise AchievementCatalogError(f"Цель ачивки должна быть больше нуля: {', '.join(wrong)}")
