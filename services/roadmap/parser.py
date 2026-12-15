"""
Разбор документа планов в формате Markdown

Документ устроен так: заголовок первого уровня — название, строка «Обновлено: …»,
части второго уровня, разделы третьего уровня с пунктами «- [x]» и «- [ ]».
Продолжение пункта идёт на следующих строках с отступом. Таблица в части
«Карта этапов» даёт этапы.
"""

import re
from collections.abc import Iterator
from dataclasses import dataclass, field
from datetime import datetime
from typing import Final

from services.roadmap.schema import PlanItem, PlanPart, PlanSection, Roadmap, Stage

STAGES_PART: Final = "Карта этапов"
UPDATED_PREFIX: Final = "Обновлено:"
# Пункт без заголовка третьего уровня попадает в раздел с названием части
CHECKBOX: Final = re.compile(r"^- \[(?P<mark>[ xX])\] (?P<text>.*)$")
LINK: Final = re.compile(r"\[([^\]]+)\]\([^)]+\)")
TABLE_SEPARATOR: Final = re.compile(r"^\|[\s:|-]+\|$")
CONTINUATION_INDENT: Final = "  "


def plain(text: str) -> str:
    """
    Убрать ссылки и жирный шрифт Markdown, оставив текст; код в обратных кавычках сохраняется
    """
    return LINK.sub(r"\1", text).replace("**", "").strip()


def table_cells(line: str) -> list[str]:
    """
    Ячейки строки таблицы Markdown
    """
    return [plain(cell) for cell in line.strip().strip("|").split("|")]


@dataclass
class _Section:
    """
    Раздел в процессе разбора
    """

    title: str
    items: list[list[str]] = field(default_factory=list)
    marks: list[bool] = field(default_factory=list)

    def build(self) -> PlanSection:
        """
        Собрать модель раздела, склеив строки продолжения пунктов
        """
        return PlanSection(
            title=self.title,
            items=[
                PlanItem(text=plain(" ".join(lines)), done=done)
                for lines, done in zip(self.items, self.marks, strict=True)
            ],
        )


@dataclass
class _Part:
    """
    Часть в процессе разбора
    """

    title: str
    sections: list[_Section] = field(default_factory=list)

    def current(self) -> _Section:
        """
        Раздел, куда идут пункты; без заголовка третьего уровня — раздел с именем части
        """
        if not self.sections:
            self.sections.append(_Section(self.title))
        return self.sections[-1]

    def build(self) -> PlanPart:
        """
        Собрать модель части без пустых разделов-заглушек
        """
        sections = [section.build() for section in self.sections]
        return PlanPart(
            title=self.title,
            sections=[s for s in sections if s.items or s.title != self.title],
        )


def _lines(text: str) -> Iterator[str]:
    """
    Строки документа без завершающих пробелов и без блоков кода
    """
    fenced = False
    for line in text.splitlines():
        if line.lstrip().startswith("```"):
            fenced = not fenced
            continue
        if not fenced:
            yield line.rstrip()


def parse_roadmap(text: str, modified_at: datetime) -> Roadmap:
    """
    Разобрать документ планов
    """
    title, updated = "", None
    parts: list[_Part] = []
    stages: list[Stage] = []
    in_item = False
    for line in _lines(text):
        if line.startswith("# "):
            title = plain(line[2:])
        elif line.startswith(UPDATED_PREFIX) and updated is None:
            updated = line.removeprefix(UPDATED_PREFIX).strip().rstrip(".")
        elif line.startswith("## "):
            parts.append(_Part(plain(line[3:])))
        elif line.startswith("### ") and parts:
            parts[-1].sections.append(_Section(plain(line[4:])))
        elif parts and parts[-1].title == STAGES_PART and line.startswith("|"):
            cells = table_cells(line)
            if not TABLE_SEPARATOR.match(line) and len(cells) >= 3 and cells[0] != "Этап":
                stages.append(Stage(title=cells[0], status=cells[1], result=cells[2]))
        elif parts and (match := CHECKBOX.match(line)):
            section = parts[-1].current()
            section.items.append([match["text"]])
            section.marks.append(match["mark"] != " ")
            in_item = True
            continue
        elif in_item and line.startswith(CONTINUATION_INDENT) and line.strip():
            parts[-1].current().items[-1].append(line.strip())
            continue
        in_item = False
    return Roadmap(
        title=title,
        updated=updated,
        modified_at=modified_at,
        stages=stages,
        parts=[built for part in parts if (built := part.build()).sections],
    )
