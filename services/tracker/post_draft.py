"""
Текст заготовки поста о позиции трекера в HTML редактора публикаций
"""

from html import escape
from typing import Final

from services.tracker.diary_note import FinishedItem, fact_lines

TITLE_LENGTH: Final = 200
# Совпадает с TEXT_LIMIT сервиса Publications: длиннее текст заготовки не примут
TEXT_LENGTH: Final = 200_000


def paragraph(lines: list[str]) -> str:
    """
    Абзац HTML из строк, разделённых переносом
    """
    return f"<p>{'<br>'.join(escape(line) for line in lines)}</p>"


def draft_title(item: FinishedItem) -> str:
    """
    Заголовок заготовки — название позиции в пределах длины заголовка публикации
    """
    title = item.title.strip()
    return title if len(title) <= TITLE_LENGTH else f"{title[: TITLE_LENGTH - 1]}…"


def draft_text(item: FinishedItem) -> str:
    """
    Сведения о позиции первым абзацем и мысли о ней абзацами, как они написаны

    Абзацы, которые не помещаются в лимит текста публикации, отбрасываются.
    """
    blocks = [paragraph(facts)] if (facts := fact_lines(item)) else []
    comment = (item.comment or "").strip()
    for block in comment.split("\n\n") if comment else []:
        if lines := [line.strip() for line in block.splitlines() if line.strip()]:
            blocks.append(paragraph(lines))
    return "".join(within_limit(blocks, TEXT_LENGTH))


def within_limit(blocks: list[str], limit: int) -> list[str]:
    """
    Первые блоки, суммарная длина которых не превышает лимит
    """
    kept: list[str] = []
    total = 0
    for block in blocks:
        total += len(block)
        if total > limit:
            break
        kept.append(block)
    return kept
