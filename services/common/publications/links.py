"""
Сверка ссылок на заготовки публикаций с тем, что ещё есть в Publications
"""

from collections.abc import Sequence
from itertools import batched
from typing import Final
from uuid import UUID

from services.common.publications.contracts import ExistingPublications

__all__ = ["PUBLICATIONS_CHECK_BATCH", "gone_publications"]

# Сколько заготовок сверяется с Publications за один запрос; совпадает с пределом Publications
PUBLICATIONS_CHECK_BATCH: Final = 1000


async def gone_publications(
    publications: ExistingPublications, linked: Sequence[UUID]
) -> set[UUID]:
    """
    Вернуть заготовки из переданных, которых в Publications уже нет

    Недоступность Publications передаётся вызывающему как PublicationsUnavailableError.
    """
    existing: set[UUID] = set()
    for batch in batched(linked, PUBLICATIONS_CHECK_BATCH, strict=False):
        existing |= await publications.existing(batch)
    return set(linked) - existing
