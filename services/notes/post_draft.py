"""
Как запись превращается в заготовку поста: заголовок, текст в HTML редактора и план
"""

import re
from collections.abc import Sequence
from html import escape
from typing import Final

from services.notes.contracts import NoteData
from services.notes.heading import heading

# Пределы полей заготовки в Publications
POST_TITLE_LIMIT: Final = 200
PLAN_POINT_LIMIT: Final = 1000
PLAN_POINTS_LIMIT: Final = 200
ELLIPSIS: Final = "…"
PARAGRAPH_BREAK: Final = re.compile(r"\n\s*\n")


def shorten(text: str, limit: int) -> str:
    """
    Укоротить текст до предела, обозначив обрыв многоточием
    """
    if len(text) <= limit:
        return text
    return text[: limit - len(ELLIPSIS)].rstrip() + ELLIPSIS


def note_source(note_id: object) -> str:
    """
    Источник заготовки: по нему Publications не создаёт вторую заготовку той же записи
    """
    return f"notes:{note_id}"


def draft_title(note: NoteData) -> str:
    """
    Заголовок поста: заголовок записи или первая строка её текста
    """
    return shorten(heading(note.title, note.body), POST_TITLE_LIMIT)


def draft_text(body: str) -> str:
    """
    Текст записи в HTML редактора публикаций: пустая строка начинает новый абзац,
    перенос строки внутри абзаца сохраняется
    """
    paragraphs = (part.strip() for part in PARAGRAPH_BREAK.split(body.replace("\r\n", "\n")))
    return "".join(
        "<p>" + "<br>".join(escape(line) for line in paragraph.split("\n")) + "</p>"
        for paragraph in paragraphs
        if paragraph
    )


def draft_plan(note: NoteData) -> Sequence[str]:
    """
    План поста из шагов записи: несделанные и сделанные, в их порядке
    """
    return [shorten(step.text, PLAN_POINT_LIMIT) for step in note.steps[:PLAN_POINTS_LIMIT]]
