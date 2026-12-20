"""
Теги записей: нижний регистр, без решётки в начале и без повторов
"""

from typing import Annotated, Final

from pydantic import AfterValidator, BaseModel, StringConstraints

TAG_LENGTH: Final = 50


def clean_tag(tag: str) -> str:
    """
    Убрать решётку в начале, как в Telegram и Obsidian: «#идеи» и «идеи» — один тег
    """
    cleaned = tag.removeprefix("#").strip()
    if not cleaned:
        raise ValueError("Тег не может быть пустым")
    return cleaned


def unique_tags(tags: list[str]) -> list[str]:
    """
    Убрать повторы тегов, сохранив порядок ввода
    """
    return list(dict.fromkeys(tags))


Tag = Annotated[
    str,
    StringConstraints(strip_whitespace=True, to_lower=True, min_length=1, max_length=TAG_LENGTH),
    AfterValidator(clean_tag),
]


class TagUsage(BaseModel):
    """
    Тег и число записей с ним
    """

    name: str
    count: int
