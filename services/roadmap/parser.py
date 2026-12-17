"""
Разбор документа планов в формате Markdown

Документ устроен так: заголовок первого уровня — название, части второго уровня,
разделы третьего уровня с пунктами «- [x]» и «- [ ]». Продолжение пункта идёт на
следующих строках с отступом. Таблица в части «Карта этапов» даёт этапы. В начале
текста пункта могут стоять метки состояния и приоритета в квадратных скобках,
например «- [ ] [в работе] [высокий приоритет] Текст»; их пишет выгрузка планов.
"""

import re
from collections.abc import Iterator
from dataclasses import dataclass, field
from typing import Final

from services.roadmap.enums import ItemPriority, ItemStatus

STAGES_PART: Final = "Карта этапов"
STAGES_HEADER: Final = ("Этап", "Статус", "Результат")
CHECKBOX: Final = re.compile(r"^- \[(?P<mark>[ xX])\] (?P<text>.*)$")
LINK: Final = re.compile(r"\[([^\]]+)\]\([^)]+\)")
TABLE_SEPARATOR: Final = re.compile(r"^\|[\s:|-]+\|$")
LEADING_TAG: Final = re.compile(r"^\[(?P<tag>[^\]]+)\]\s*")
CONTINUATION_INDENT: Final = "  "
# Метки, которыми выгрузка отмечает состояние и приоритет пункта
STATUS_TAGS: Final[dict[ItemStatus, str]] = {
    ItemStatus.IN_PROGRESS: "в работе",
    ItemStatus.CANCELLED: "отменено",
}
PRIORITY_TAGS: Final[dict[ItemPriority, str]] = {
    ItemPriority.HIGH: "высокий приоритет",
    ItemPriority.MEDIUM: "средний приоритет",
    ItemPriority.LOW: "низкий приоритет",
}
_STATUS_BY_TAG: Final = {tag: status for status, tag in STATUS_TAGS.items()}
_PRIORITY_BY_TAG: Final = {tag: priority for priority, tag in PRIORITY_TAGS.items()}


@dataclass(frozen=True, slots=True)
class ParsedItem:
    """
    Пункт документа
    """

    text: str
    status: ItemStatus
    priority: ItemPriority | None = None


@dataclass(slots=True)
class ParsedSection:
    """
    Раздел документа; пункты части без заголовка третьего уровня идут в раздел с её именем
    """

    title: str
    items: list[ParsedItem] = field(default_factory=list)


@dataclass(slots=True)
class ParsedPart:
    """
    Часть документа второго уровня
    """

    title: str
    sections: list[ParsedSection] = field(default_factory=list)


@dataclass(frozen=True, slots=True)
class ParsedStage:
    """
    Строка карты этапов
    """

    title: str
    status: str
    result: str


@dataclass(frozen=True, slots=True)
class ParsedRoadmap:
    """
    Части с пунктами и карта этапов документа
    """

    parts: list[ParsedPart]
    stages: list[ParsedStage]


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


def parse_item(text: str, checked: bool) -> ParsedItem:
    """
    Выделить из текста пункта метки состояния и приоритета; неизвестные метки остаются в тексте
    """
    status = ItemStatus.DONE if checked else ItemStatus.PLANNED
    priority = None
    while match := LEADING_TAG.match(text):
        tag = match["tag"].strip().lower()
        if tag in _STATUS_BY_TAG:
            status = _STATUS_BY_TAG[tag]
        elif tag in _PRIORITY_BY_TAG:
            priority = _PRIORITY_BY_TAG[tag]
        else:
            break
        text = text[match.end() :]
    return ParsedItem(text=plain(text), status=status, priority=priority)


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


@dataclass
class _Builder:
    """
    Состояние разбора: части, этапы и пункт, к которому идут строки продолжения
    """

    parts: list[ParsedPart] = field(default_factory=list)
    stages: list[ParsedStage] = field(default_factory=list)
    lines: list[str] | None = None
    checked: bool = False

    def section(self) -> ParsedSection:
        """
        Раздел, куда идут пункты; без заголовка третьего уровня — раздел с именем части
        """
        part = self.parts[-1]
        if not part.sections:
            part.sections.append(ParsedSection(part.title))
        return part.sections[-1]

    def finish_item(self) -> None:
        """
        Склеить строки накопленного пункта и добавить его в текущий раздел
        """
        if self.lines is not None:
            self.section().items.append(parse_item(" ".join(self.lines), self.checked))
            self.lines = None

    def stage(self, line: str) -> None:
        """
        Добавить строку таблицы этапов, пропустив заголовок и разделитель
        """
        cells = table_cells(line)
        if not TABLE_SEPARATOR.match(line) and len(cells) >= 3 and cells[0] != STAGES_HEADER[0]:
            self.stages.append(ParsedStage(title=cells[0], status=cells[1], result=cells[2]))

    def build(self) -> ParsedRoadmap:
        """
        Собрать результат без пустых разделов и частей
        """
        self.finish_item()
        parts = []
        for part in self.parts:
            part.sections = [s for s in part.sections if s.items or s.title != part.title]
            if part.sections:
                parts.append(part)
        return ParsedRoadmap(parts=parts, stages=self.stages)


def parse_roadmap(text: str) -> ParsedRoadmap:
    """
    Разобрать документ планов
    """
    builder = _Builder()
    for line in _lines(text):
        if builder.lines is not None and line.startswith(CONTINUATION_INDENT) and line.strip():
            builder.lines.append(line.strip())
            continue
        builder.finish_item()
        if line.startswith("## "):
            builder.parts.append(ParsedPart(plain(line[3:])))
        elif line.startswith("### ") and builder.parts:
            builder.parts[-1].sections.append(ParsedSection(plain(line[4:])))
        elif builder.parts and builder.parts[-1].title == STAGES_PART and line.startswith("|"):
            builder.stage(line)
        elif builder.parts and (match := CHECKBOX.match(line)):
            builder.lines = [match["text"]]
            builder.checked = match["mark"] != " "
    return builder.build()
