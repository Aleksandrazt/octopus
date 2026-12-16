"""
Ограничения входа исполнителя разработки, общие для Development и Execution Worker
"""

from typing import Final

COMMENT_AUTHOR_MAX: Final = 256
COMMENT_TEXT_MAX: Final = 16000
COMMENT_DATE_MAX: Final = 64
TRUNCATED_MARK: Final = "\n… [комментарий обрезан]"


def clip(text: str, limit: int, mark: str = "") -> str:
    """
    Обрезает текст до предела вместе с пометкой, если он длиннее
    """
    if len(text) <= limit:
        return text
    return text[: limit - len(mark)] + mark
