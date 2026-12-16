"""
Заготовка поста о позиции трекера: заголовок и план, по которому пишется текст
"""

from typing import Final

from services.tracker.diary_note import FinishedItem, fact_lines

TITLE_LENGTH: Final = 200
# Совпадают с PLAN_POINTS_LIMIT и PLAN_POINT_LIMIT сервиса Publications: больше план не примет
PLAN_POINTS: Final = 200
POINT_LENGTH: Final = 1000


def clipped(text: str, limit: int) -> str:
    """
    Строка в пределах длины; обрезанная заканчивается многоточием
    """
    return text if len(text) <= limit else f"{text[: limit - 1]}…"


def draft_title(item: FinishedItem) -> str:
    """
    Заголовок заготовки — название позиции в пределах длины заголовка публикации
    """
    return clipped(item.title.strip(), TITLE_LENGTH)


def draft_plan(item: FinishedItem) -> list[str]:
    """
    Сведения о позиции и строки заметок пунктами плана

    Заметки — это скелет поста, а не его текст: автор подглядывает в план, пока пишет,
    и отмечает упомянутое. Пустые строки пропускаются, лишние пункты отбрасываются.
    """
    notes = (line.strip() for line in (item.comment or "").splitlines())
    points = [*fact_lines(item), *(line for line in notes if line)]
    return [clipped(point, POINT_LENGTH) for point in points[:PLAN_POINTS]]
