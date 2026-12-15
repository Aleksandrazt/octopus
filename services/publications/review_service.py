"""
Сценарий AI-проверки текста публикации: вычитка с правкой и читательская рецензия
"""

import asyncio
from collections.abc import Callable
from typing import Final, Protocol
from uuid import UUID

from services.common.ai.base import TEXT_OUTPUT_LIMIT, AIAdapter, AIError, AIProvider
from services.common.db.transactions import Transactions
from services.common.db.unit_of_work import UnitOfWork
from services.publications.contracts import PublicationStores, ReviewData
from services.publications.enums import ReviewKind, VersionSource
from services.publications.html_text import html_to_text
from services.publications.publication_policy import (
    PublicationConflictError,
    is_complete_proofreading,
)
from services.publications.review_prompts import ReviewAnswer, parse_answer, review_instruction
from services.publications.schema.publication import (
    TEXT_LIMIT,
    RequestReview,
    StoredReview,
    StoredVersion,
)
from services.publications.service import (
    PublicationNotFoundError,
    locked_publication,
    snapshot_text,
)

# Виды проверок, результат которых заменяет текст публикации
TEXT_CHANGING: Final = frozenset({ReviewKind.PROOFREADING})
# Вычитка возвращает весь текст и уточнения к нему, рецензия — отклик обычной длины
OUTPUT_LIMITS: Final = {
    ReviewKind.PROOFREADING: TEXT_LIMIT + TEXT_OUTPUT_LIMIT,
    ReviewKind.READING: TEXT_OUTPUT_LIMIT,
}


class Adapters(Protocol):
    """
    Источник AI-адаптеров по провайдеру
    """

    async def adapter(self, provider: AIProvider) -> AIAdapter:
        """
        Возвращает адаптер с актуальным ключом
        """
        ...


def ensure_full_text(provider_name: str, source_text: str, result: str) -> None:
    """
    Не дать заменить текст оборванным или слишком длинным ответом модели
    """
    if len(result) > TEXT_LIMIT:
        raise AIError(f"{provider_name} вернул текст длиннее {TEXT_LIMIT} символов")
    if not is_complete_proofreading(len(html_to_text(source_text)), len(html_to_text(result))):
        raise AIError(f"{provider_name} вернул оборванный текст; текст публикации не изменён")


class ReviewService[Session]:
    """
    Отправляет текущий текст выбранному провайдеру и сохраняет результат

    Запрос к провайдеру выполняется вне транзакции базы. Вычитка заменяет текст
    публикации, сохранив прежний авторской версией; рецензия текст не меняет.
    """

    def __init__(
        self,
        engine: Transactions[Session],
        stores_factory: Callable[[Session], PublicationStores],
        adapters: Adapters,
        timeout: float,
    ) -> None:
        """
        Сохранить движок, фабрику репозиториев, реестр адаптеров и бюджет запроса
        """
        self._stores = UnitOfWork(engine, stores_factory)
        self._adapters = adapters
        self._timeout = timeout

    async def review(self, publication_id: UUID, request: RequestReview) -> ReviewData:
        """
        Проверить текст публикации и сохранить ответ провайдера
        """
        async with self._stores() as stores:
            publication = await stores.publications.get(publication_id)
        if publication is None:
            raise PublicationNotFoundError(publication_id)
        source_text = publication.text
        if not source_text.strip():
            raise PublicationConflictError("Текст пуст: проверять нечего")
        adapter = await self._adapters.adapter(request.provider)
        raw = await asyncio.to_thread(
            adapter.generate,
            review_instruction(request.kind),
            source_text.encode("utf-8"),
            self._timeout,
            output_limit=OUTPUT_LIMITS[request.kind],
        )
        answer = parse_answer(request.kind, raw)
        if not answer.result:
            raise AIError(f"{adapter.display_name} не вернул текст")
        if request.kind in TEXT_CHANGING:
            ensure_full_text(adapter.display_name, source_text, answer.result)
        async with self._stores() as stores:
            if request.kind in TEXT_CHANGING:
                await self._apply(stores, publication_id, source_text, request, answer)
            elif await stores.publications.get(publication_id) is None:
                raise PublicationNotFoundError(publication_id)
            return await stores.reviews.create(
                StoredReview(
                    publication_id=publication_id,
                    provider=request.provider,
                    kind=request.kind,
                    source_text=source_text,
                    result=answer.result,
                    notes=answer.notes,
                )
            )

    async def _apply(
        self,
        stores: PublicationStores,
        publication_id: UUID,
        source_text: str,
        request: RequestReview,
        answer: ReviewAnswer,
    ) -> None:
        """
        Заменить текст исправленным, сохранив авторскую версию и версию вычитки

        Если текст поменяли, пока шла проверка, правка не применяется: иначе
        потерялись бы изменения автора.
        """
        publication = await locked_publication(stores, publication_id)
        if publication.text != source_text:
            raise PublicationConflictError(
                "Текст изменился во время проверки; отправь его на проверку ещё раз"
            )
        await snapshot_text(stores, publication)
        await stores.publications.set_text(publication_id, answer.result)
        await stores.versions.create(
            StoredVersion(
                publication_id=publication_id,
                text=answer.result,
                source=VersionSource.PROOFREADING,
                provider=request.provider,
            )
        )
