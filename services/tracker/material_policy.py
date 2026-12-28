"""
Каких материалов публикации нет у позиции трекера и каких материалов позиции нет в публикации
"""

from collections.abc import Callable, Iterable, Sequence
from dataclasses import replace

from services.common.publications.contracts import PublicationPoint, PublicationQuote
from services.tracker.contracts import ItemData, PassData, QuoteData
from services.tracker.diary_sync import finished_item
from services.tracker.post_draft import POINT_LENGTH, clipped, draft_plan


def one_line(text: str) -> str:
    """
    Текст одной строкой: заметки позиции делятся на пункты плана по строкам
    """
    return " ".join(text.split())


def text_key(text: str) -> str:
    """
    Ключ сравнения текстов без учёта регистра и пробелов
    """
    return one_line(text).casefold()


def unseen[T](records: Iterable[T], text: Callable[[T], str], known: Iterable[str]) -> list[T]:
    """
    Записи с новым непустым текстом: без известных и без повторов между собой
    """
    seen = {text_key(value) for value in known} | {""}
    fresh: list[T] = []
    for record in records:
        key = text_key(text(record))
        if key not in seen:
            seen.add(key)
            fresh.append(record)
    return fresh


def missing_quotes(quotes: Sequence[PublicationQuote], item: ItemData) -> list[PublicationQuote]:
    """
    Цитаты публикации, текста которых нет у позиции
    """
    return unseen(quotes, lambda quote: quote.text, (quote.text for quote in item.quotes))


def missing_notes(
    plan: Sequence[PublicationPoint], item: ItemData, record: ItemData | PassData
) -> list[str]:
    """
    Пункты плана, которых нет в мыслях о позиции, её сведениях и отдельных заметках

    record — раз, о котором публикация: прошлый или сама позиция. Мысли, оценка и платформа
    у каждого раза свои. Сведения («Автор: …») попали в план из самой позиции, возвращать их
    незачем. Длинная строка уходит в план обрезанной, поэтому и сравнивается обрезанной.
    """
    described = replace(
        finished_item(item),
        rating=record.rating,
        platform=record.platform,
        comment=record.comment,
    )
    lines = [
        clipped(line.strip(), POINT_LENGTH)
        for text in (record.comment, *(note.text for note in item.notes))
        for line in (text or "").splitlines()
    ]
    known = [*draft_plan(described), *lines]
    return [one_line(point.text) for point in unseen(plan, lambda point: point.text, known)]


def unpublished_quotes(
    quotes: Sequence[QuoteData], published: Sequence[PublicationQuote]
) -> list[QuoteData]:
    """
    Цитаты позиции, текста которых нет в публикации
    """
    return unseen(quotes, lambda quote: quote.text, (quote.text for quote in published))


def unpublished_notes(record: ItemData | PassData, plan: Sequence[PublicationPoint]) -> list[str]:
    """
    Строки мыслей о позиции, которых нет в плане публикации

    record — раз, о котором публикация. Строка обрезается так же, как при создании заготовки.
    """
    lines = [clipped(line.strip(), POINT_LENGTH) for line in (record.comment or "").splitlines()]
    return unseen(lines, lambda line: line, (point.text for point in plan))


def with_notes(comment: str | None, notes: Sequence[str]) -> str:
    """
    Мысли о позиции с новыми строками в конце
    """
    return "\n".join([*filter(None, [(comment or "").rstrip()]), *notes])
