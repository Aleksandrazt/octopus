"""
Топ авторов по байесовскому среднему оценок
"""

from collections.abc import Sequence

from services.tracker.schema.item import CreatorStats, TopCreator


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


def top_creators(stats: Sequence[CreatorStats], threshold: int, limit: int) -> list[TopCreator]:
    """
    Упорядочить авторов по взвешенной оценке, при равенстве — по числу работ и имени
    """
    overall = overall_average(stats)
    ranked = [
        TopCreator(**item.model_dump(), score=bayesian_score(item, overall, threshold))
        for item in stats
    ]
    ranked.sort(key=lambda item: (-item.score, -item.count, item.creator.casefold()))
    return ranked[:limit]
