"""
Заготовка поста из записи в сервисе публикаций и сверка удалённых заготовок
"""

from collections.abc import Callable, Sequence
from itertools import batched
from typing import Final, Protocol
from uuid import UUID

from services.common.db.transactions import Transactions
from services.notes.contracts import Notes
from services.notes.post_draft import draft_plan, draft_text, draft_title, note_source

# Сколько заготовок сверяется с Publications за один запрос
PUBLICATIONS_CHECK_BATCH: Final = 1000


class NoteNotFoundError(Exception):
    """
    Записи, из которой просят заготовку, нет
    """


class PublicationDrafts(Protocol):
    """
    Заготовки публикаций, нужные заметкам
    """

    async def create_draft(
        self, title: str, text: str, plan: Sequence[str], source_key: str
    ) -> UUID:
        """
        Создаёт заготовку или возвращает уже созданную из того же источника
        """
        ...

    async def existing(self, publication_ids: Sequence[UUID]) -> set[UUID]:
        """
        Возвращает те из заготовок, которые ещё есть
        """
        ...


class PostDrafter[Session]:
    """
    Создаёт заготовку поста из записи: заголовок, текст и план из шагов

    Повторный запрос возвращает ту же заготовку: Publications узнаёт её по источнику.
    Если заготовку удалили, создаётся новая с текущим текстом записи.
    """

    def __init__(
        self,
        engine: Transactions[Session],
        notes_factory: Callable[[Session], Notes],
        publications: PublicationDrafts,
    ) -> None:
        """
        Сохранить движок, фабрику репозиториев записей и клиент Publications
        """
        self._engine = engine
        self._notes_factory = notes_factory
        self._publications = publications

    async def draft(self, note_id: UUID) -> UUID:
        """
        Создать заготовку поста из записи или вернуть уже созданную

        Недоступность Publications передаётся вызывающему как PublicationsUnavailableError.
        """
        async with self._engine.transaction() as session:
            note = await self._notes_factory(session).get(note_id)
        if note is None:
            raise NoteNotFoundError(note_id)
        publication_id = await self._publications.create_draft(
            draft_title(note), draft_text(note.body), draft_plan(note), note_source(note.id_)
        )
        if publication_id != note.publication_id:
            async with self._engine.transaction() as session:
                await self._notes_factory(session).set_publication(note.id_, publication_id)
        return publication_id

    async def forget_deleted(self) -> int:
        """
        Убрать у записей ссылки на удалённые заготовки и вернуть их число
        """
        async with self._engine.transaction() as session:
            linked = await self._notes_factory(session).publications()
        existing: set[UUID] = set()
        for batch in batched(linked, PUBLICATIONS_CHECK_BATCH, strict=False):
            existing |= await self._publications.existing(batch)
        gone = set(linked) - existing
        if not gone:
            return 0
        async with self._engine.transaction() as session:
            return await self._notes_factory(session).forget_publications(gone)
