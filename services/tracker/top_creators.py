"""
Топ авторов по байесовскому среднему оценок
"""

from collections.abc import Sequence
from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class CreatorStats:
    """
    Автор и его оценённые работы: число и средняя оценка
    """

    creator: str
    count: int
    average: float


@dataclass(frozen=True, slots=True)
class RankedCreator:
    """
    Автор в топе: средняя оценка, число работ и взвешенная оценка для порядка
    """

    creator: str
    count: int
    average: float
    score: float


def overall_average(stats: Sequence[CreatorStats]) -> float:
    """
    Средняя оценка по всем оценённым работам раздела
    """
    total = sum(item.count for item in stats)
    return sum(item.average * item.count for item in stats) / total if total else 0.0


def bayesian_score(item: CreatorStats, overall: float, threshold: int) -> float:
    """
    Взвешенная оценка (v·R + m·C) / (v + m), как в рейтинге IMDb

    R — средняя оценка автора, v — число его оценённых работ, C — средняя оценка раздела,
    m — порог. Пока работ мало, оценка тянется к средней по разделу, поэтому одна
    работа на 10 не обходит двадцать работ в среднем на 9.
    """
    weight = item.count + threshold
    return (item.count * item.average + threshold * overall) / weight if weight else 0.0


def top_creators(stats: Sequence[CreatorStats], threshold: int, limit: int) -> list[RankedCreator]:
    """
    Упорядочить авторов по взвешенной оценке, при равенстве — по числу работ и имени
    """
    overall = overall_average(stats)
    ranked = [
        RankedCreator(
            creator=item.creator,
            count=item.count,
            average=item.average,
            score=bayesian_score(item, overall, threshold),
        )
        for item in stats
    ]
    ranked.sort(key=lambda item: (-item.score, -item.count, item.creator.casefold()))
    return ranked[:limit]
