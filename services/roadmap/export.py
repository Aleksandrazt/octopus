"""
Выгрузка планов и багов в Markdown: по сервисам, сверху вниз по важности
"""

from collections.abc import Mapping
from typing import Final

from services.roadmap.board import RoadmapData, TaskEntry
from services.roadmap.enums import TaskKind

DOCUMENT_TITLE: Final = "Командный центр «Осьминога»"
KIND_TITLES: Final[Mapping[TaskKind, str]] = {TaskKind.PLAN: "Планы", TaskKind.BUG: "Баги"}


def task_line(task: TaskEntry) -> str:
    """
    Строка записи с флажком «сделано»
    """
    return f"- [{'x' if task.done else ' '}] {task.text}"


def kind_block(roadmap: RoadmapData, kind: TaskKind) -> list[str]:
    """
    Раздел одного вида: сервисы с записями, пустые пропускаются
    """
    lines = [f"## {KIND_TITLES[kind]}", ""]
    for info in roadmap.areas:
        tasks = [task for task in roadmap.tasks if task.kind == kind and task.area == info.area]
        if tasks:
            lines += [f"### {info.title}", "", *(task_line(task) for task in tasks), ""]
    return lines


def render_markdown(roadmap: RoadmapData, title: str = DOCUMENT_TITLE) -> str:
    """
    Документ целиком: заголовок, планы и баги
    """
    lines = [f"# {title}", ""]
    for kind in TaskKind:
        lines += kind_block(roadmap, kind)
    return "\n".join(lines).rstrip() + "\n"
