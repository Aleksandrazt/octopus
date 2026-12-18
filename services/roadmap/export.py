"""
Выгрузка планов в Markdown в формате docs/progress.md

Выгрузку снова разбирает parser: состояние «в работе» и «отменено» и приоритет
пишутся метками перед текстом пункта, отменённый пункт отмечен флажком.
"""

from typing import Final

from services.roadmap.enums import ItemStatus
from services.roadmap.parser import PRIORITY_TAGS, STAGES_HEADER, STAGES_PART, STATUS_TAGS
from services.roadmap.schema import PlanItem, PlanPart, Roadmap, Stage

CHECKED_STATUSES: Final = frozenset({ItemStatus.DONE, ItemStatus.CANCELLED})
# Заголовок первого уровня docs/progress.md: выгрузкой заменяют файл целиком, а без
# заголовка в первой строке markdownlint (MD041) не пропускает коммит
DOCUMENT_TITLE: Final = "Этапы и прогресс «Осьминога»"


def item_line(item: PlanItem) -> str:
    """
    Строка пункта с флажком и метками
    """
    mark = "x" if item.status in CHECKED_STATUSES else " "
    tags = [
        tag
        for tag in (STATUS_TAGS.get(item.status), item.priority and PRIORITY_TAGS[item.priority])
        if tag
    ]
    prefix = "".join(f"[{tag}] " for tag in tags)
    return f"- [{mark}] {prefix}{item.text}"


def table_row(cells: tuple[str, ...]) -> str:
    """
    Строка таблицы Markdown; вертикальная черта внутри ячейки экранируется
    """
    return "| " + " | ".join(cell.replace("|", "\\|") for cell in cells) + " |"


def stages_block(stages: list[Stage]) -> list[str]:
    """
    Часть «Карта этапов» с таблицей
    """
    rows = [table_row((stage.title, stage.status, stage.result)) for stage in stages]
    separator = table_row(tuple("---" for _ in STAGES_HEADER))
    return [f"## {STAGES_PART}", "", table_row(STAGES_HEADER), separator, *rows, ""]


def part_block(part: PlanPart) -> list[str]:
    """
    Часть с разделами; первый раздел с именем части пишется пунктами без своего заголовка
    """
    lines = [f"## {part.title}", ""]
    for index, section in enumerate(part.sections):
        if index or section.title != part.title:
            lines += [f"### {section.title}", ""]
        if section.items:
            lines += [*(item_line(item) for item in section.items), ""]
    return lines


def render_markdown(roadmap: Roadmap) -> str:
    """
    Документ целиком: заголовок, карта этапов и части с пунктами по порядку
    """
    lines = [f"# {DOCUMENT_TITLE}", ""]
    lines += stages_block(roadmap.stages) if roadmap.stages else []
    for part in roadmap.parts:
        lines += part_block(part)
    return "\n".join(lines).rstrip() + "\n"
