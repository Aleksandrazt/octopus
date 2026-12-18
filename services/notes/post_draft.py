"""
Как запись превращается в заготовку поста: заголовок, текст в HTML редактора и план
"""

from collections.abc import Sequence
from typing import Final

from services.common.post_html import text_to_html
from services.notes.contracts import NoteData
from services.notes.heading import heading

# Пределы полей заготовки в Publications
POST_TITLE_LIMIT: Final = 200
PLAN_POINT_LIMIT: Final = 1000
PLAN_POINTS_LIMIT: Final = 200
ELLIPSIS: Final = "…"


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
    return text_to_html(body)


def draft_plan(note: NoteData) -> Sequence[str]:
    """
    План поста из шагов записи: несделанные и сделанные, в их порядке
    """
    return [shorten(step.text, PLAN_POINT_LIMIT) for step in note.steps[:PLAN_POINTS_LIMIT]]
