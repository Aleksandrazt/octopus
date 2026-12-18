"""
Текст поста в HTML редактора публикаций и обратно
"""

import re
from html import escape, unescape
from typing import Final

PARAGRAPH_BREAK: Final = re.compile(r"\n\s*\n")
LINE_BREAK: Final = re.compile(r"<br\s*/?>", re.IGNORECASE)
PARAGRAPH_END: Final = re.compile(r"</p\s*>", re.IGNORECASE)
TAG: Final = re.compile(r"<[^>]+>")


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


def html_to_text(html: str) -> str:
    """
    HTML поста обратно в простой текст: абзацы через пустую строку, без разметки
    """
    marked = PARAGRAPH_END.sub("\n\n", LINE_BREAK.sub("\n", html))
    paragraphs = (part.strip() for part in PARAGRAPH_BREAK.split(unescape(TAG.sub("", marked))))
    return "\n\n".join(paragraph for paragraph in paragraphs if paragraph)
