"""
Публикации в боте: список заготовок и публикаций в работе и карточка публикации
"""

from typing import Final

from services.telegram.contracts import Publications, Reply, SectionUnavailableError
from services.telegram.publication_views import publication_reply, publications_reply

NO_PUBLICATIONS: Final = "Публикации не подключены к боту"
POST_GONE: Final = "Публикации больше нет"
# Столько публикаций помещается кнопками в одно сообщение без прокрутки
POSTS_LIMIT: Final = 10


class PublicationScreens:
    """
    Показывает публикации в работе и карточку публикации
    """

    def __init__(self, publications: Publications | None, can_create: bool) -> None:
        """
        Запомнить раздел и то, умеет ли бот создавать заготовки
        """
        self._publications = publications
        self._can_create = can_create

    async def recent(self) -> Reply:
        """
        Заготовки и публикации в работе кнопками
        """
        items = await self._require().recent(POSTS_LIMIT)
        return publications_reply(items, self._can_create)

    async def card(self, publication_id: str) -> Reply | None:
        """
        Карточка публикации или None, если её нет
        """
        publication = await self._require().publication(publication_id)
        return None if publication is None else publication_reply(publication)

    def _require(self) -> Publications:
        """
        Раздел или понятный отказ, если его адрес не настроен
        """
        if self._publications is None:
            raise SectionUnavailableError(NO_PUBLICATIONS)
        return self._publications
