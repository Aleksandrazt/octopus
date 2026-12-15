"""
Преобразование HTML редактора в обычный текст с абзацами
"""

import re
from html.parser import HTMLParser
from typing import Final, override

# Теги, после которых начинается новая строка
BLOCK_TAGS: Final = frozenset(
    {"p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "li", "pre", "ul", "ol"}
)
EXTRA_BLANK_LINES: Final = re.compile(r"\n{3,}")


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
        if tag == "br":
            self.parts.append("\n")
        elif tag == "li":
            self.list_item_depth += 1
            self.parts.append("\n• ")
        elif tag in BLOCK_TAGS and not self.list_item_depth:
            self.parts.append("\n\n")

    @override
    def handle_endtag(self, tag: str) -> None:
        """
        Завершить абзац после блока вне пункта списка
        """
        if tag == "li":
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
    Вернуть текст без разметки: абзацы через пустую строку, пункты списков с «•»
    """
    collector = TextCollector()
    collector.feed(html)
    collector.close()
    lines = (line.rstrip() for line in "".join(collector.parts).splitlines())
    return EXTRA_BLANK_LINES.sub("\n\n", "\n".join(lines)).strip()
