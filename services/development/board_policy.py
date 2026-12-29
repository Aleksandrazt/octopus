"""
Правила доски задач Битрикс24: лимит выборки, сводка по проектам и участие в проектах
"""

from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from typing import Final

from services.development.bitrix_models import BitrixGroup, BitrixTask

# Доска собирает выборку целиком, но не больше этого числа задач (10 страниц Битрикс24)
BOARD_LIMIT: Final = 500
# Колонка личного плана — не больше этого числа задач (4 страницы Битрикс24)
PLAN_STAGE_LIMIT: Final = 200
NO_GROUP_NAME: Final = "Без проекта"
# Роли sonet_group: A — владелец, E — модератор, K — участник; Z — заявка или приглашение
MEMBER_ROLES: Final = frozenset({"A", "E", "K"})


@dataclass(frozen=True, slots=True)
class GroupSummary:
    """
    Проект Битрикс24 и число его задач в выборке; id None — задачи без проекта
    """

    id: int | None
    name: str
    count: int


def group_summary(items: Iterable[BitrixTask]) -> list[GroupSummary]:
    """
    Посчитать задачи по проектам: сначала именованные проекты по алфавиту, затем без проекта

    Подпись проекта берётся из первой его задачи; без имени проект подписывается номером.
    """
    counts: dict[int | None, int] = {}
    names: dict[int | None, str] = {}
    for task in items:
        group_id = task.group.id if task.group else task.group_id
        counts[group_id] = counts.get(group_id, 0) + 1
        if group_id not in names:
            names[group_id] = _group_name(task) or _fallback_name(group_id)
    summaries = [
        GroupSummary(group_id, names[group_id], count) for group_id, count in counts.items()
    ]
    return sorted(summaries, key=lambda group: (group.id is None, group.name.casefold()))


def _group_name(task: BitrixTask) -> str | None:
    """
    Имя проекта задачи, если Битрикс24 его прислал
    """
    return task.group.name if task.group and task.group.name else None


def _fallback_name(group_id: int | None) -> str:
    """
    Подпись проекта без имени в ответе Битрикс24
    """
    return NO_GROUP_NAME if group_id is None else f"Проект {group_id}"


def is_member(group: BitrixGroup) -> bool:
    """
    Участие подтверждено: владелец, модератор или участник, а не заявка
    """
    return not group.role or group.role in MEMBER_ROLES


def member_groups(groups: Sequence[BitrixGroup]) -> list[BitrixGroup]:
    """
    Проекты, где владелец вебхука состоит, по названию без учёта регистра
    """
    return sorted(filter(is_member, groups), key=lambda group: group.name.casefold())
