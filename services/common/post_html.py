"""
Текст поста в HTML редактора публикаций и обратно
"""

import re
from html import escape
from html.parser import HTMLParser
from typing import Final, override

__all__ = ["html_to_text", "text_to_html"]

PARAGRAPH_BREAK: Final = re.compile(r"\n\s*\n")
EXTRA_BLANK_LINES: Final = re.compile(r"\n{3,}")
# Теги, после которых начинается новый абзац
BLOCK_TAGS: Final = frozenset(
    {"p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "li", "pre", "ul", "ol"}
)
LINE_BREAK_TAG: Final = "br"
LIST_ITEM_TAG: Final = "li"
LIST_MARKER: Final = "• "


def text_to_html(text: str) -> str:
    """
    Простой текст в HTML: пустая строка начинает абзац, перенос внутри абзаца сохраняется,
    разметка экранируется
    """
    paragraphs = (part.strip() for part in PARAGRAPH_BREAK.split(text.replace("\r\n", "\n")))
    return "".join(
        "<p>" + "<br>".join(escape(line) for line in paragraph.split("\n")) + "</p>"
        for paragraph in paragraphs
        if paragraph
    )


class TextCollector(HTMLParser):
    """
    Собирает текст документа, переводя блоки в абзацы, а пункты списков — в строки с «•»
    """

    def __init__(self) -> None:
        """
        Подготовить буфер текста и глубину вложенности пунктов списка
        """
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        # Внутри пункта списка абзацы не разрывают строку: редактор кладёт <p> в <li>
        self.list_item_depth = 0

    @override
    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        """
        Перенести строку перед блоком и отметить пункт списка
        """
        if tag == LINE_BREAK_TAG:
            self.parts.append("\n")
        elif tag == LIST_ITEM_TAG:
            self.list_item_depth += 1
            self.parts.append(f"\n{LIST_MARKER}")
        elif tag in BLOCK_TAGS and not self.list_item_depth:
            self.parts.append("\n\n")

    @override
    def handle_endtag(self, tag: str) -> None:
        """
        Завершить абзац после блока вне пункта списка
        """
        if tag == LIST_ITEM_TAG:
            self.list_item_depth = max(0, self.list_item_depth - 1)
        elif tag in BLOCK_TAGS and not self.list_item_depth:
            self.parts.append("\n\n")

    @override
    def handle_data(self, data: str) -> None:
        """
        Добавить текст узла
        """
        self.parts.append(data)


def html_to_text(html: str) -> str:
    """
    HTML поста в простой текст: абзацы через пустую строку, пункты списков с «•»
    """
    collector = TextCollector()
    collector.feed(html)
    collector.close()
    lines = (line.rstrip() for line in "".join(collector.parts).splitlines())
    return EXTRA_BLANK_LINES.sub("\n\n", "\n".join(lines)).strip()
