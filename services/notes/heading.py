"""
Как назвать запись, у которой может не быть заголовка
"""

from services.common.hashtags import without_trailing_hashtags


def heading(title: str | None, body: str) -> str:
    """
    Заголовок записи, а без него — первая непустая строка текста без #тегов в конце

    Запись без заголовка и текста база не допускает, поэтому результат не пустой.
    """
    if title:
        return title
    first = next(line.strip() for line in body.splitlines() if line.strip())
    return without_trailing_hashtags(first)
