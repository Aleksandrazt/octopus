"""
Сценарий AI-проверки текста публикации
"""

import asyncio
from collections.abc import Callable
from typing import Protocol
from uuid import UUID

from services.common.ai.base import AIAdapter, AIProvider
from services.common.db.transactions import Transactions
from services.common.db.unit_of_work import UnitOfWork
from services.publications.contracts import PublicationStores, ReviewData
from services.publications.review_prompts import review_instruction
from services.publications.schema.publication import RequestReview, StoredReview
from services.publications.service import PublicationNotFoundError


class Adapters(Protocol):
    """
    Источник AI-адаптеров по провайдеру
    """

    async def adapter(self, provider: AIProvider) -> AIAdapter:
        """
        Возвращает адаптер с актуальным ключом
        """
        ...


class ReviewService[Session]:
    """
    Отправляет текущий текст выбранному провайдеру и сохраняет результат

    Текст публикации не меняется: решение о правках принимает пользователь.
    Запрос к провайдеру выполняется вне транзакции базы.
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
        adapter = await self._adapters.adapter(request.provider)
        result = await asyncio.to_thread(
            adapter.generate,
            review_instruction(request.kind, request.mode),
            source_text.encode("utf-8"),
            self._timeout,
        )
        async with self._stores() as stores:
            if await stores.publications.get(publication_id) is None:
                raise PublicationNotFoundError(publication_id)
            return await stores.reviews.create(
                StoredReview(
                    publication_id=publication_id,
                    provider=request.provider,
                    kind=request.kind,
                    mode=request.mode,
                    source_text=source_text,
                    result=result,
                )
            )
