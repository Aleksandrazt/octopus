"""
Клиент публикаций: публикации в работе, заготовка поста из быстрой записи, картинки,
цитаты и пункты плана к публикации
"""

from collections.abc import Mapping
from http import HTTPStatus
from typing import Final

from services.telegram.contracts import PlanAdded
from services.telegram.files import upload_name
from services.telegram.models import PUBLICATION, PUBLICATIONS, Publication
from services.telegram.section_client import SectionClient

PUBLICATIONS_PATH: Final = "/publications"
# Публикации, с которыми ещё работают: заготовки и тексты в работе
OPEN_STATUSES: Final = ("draft", "in_progress")
UPLOAD_SECONDS: Final = 60
# Ответы Publications на новый пункт плана, кроме успеха: публикации нет или план полон
PLAN_REFUSALS: Final[Mapping[int, PlanAdded]] = {
    HTTPStatus.NOT_FOUND: PlanAdded.GONE,
    HTTPStatus.CONFLICT: PlanAdded.FULL,
}


class HttpPublications(SectionClient):
    """
    Заготовки постов через API сервиса Publications
    """

    service_name = "Публикации"

    async def recent(self, limit: int) -> list[Publication]:
        """
        Заготовки и публикации в работе, недавно изменённые первыми
        """
        params = {
            "status": list(OPEN_STATUSES),
            "sort_by": "updated_at",
            "direction": "desc",
            "limit": limit,
        }
        return await self._items(PUBLICATIONS, PUBLICATIONS_PATH, params)

    async def add_illustration(
        self, publication_id: str, content: bytes, content_type: str, caption: str | None
    ) -> bool:
        """
        Добавить картинку в конец альбома публикации; False, если публикации нет
        """
        return await self._exists_after(
            "POST",
            f"{PUBLICATIONS_PATH}/{publication_id}/illustrations",
            files={"file": (upload_name(content_type), content, content_type)},
            data={"caption": caption} if caption else {},
            timeout=UPLOAD_SECONDS,
        )

    async def add_quote(self, publication_id: str, text: str, source: str | None) -> bool:
        """
        Добавить цитату в конец списка публикации; False, если публикации нет
        """
        payload = {"text": text} | ({"source": source} if source else {})
        return await self._exists_after(
            "POST", f"{PUBLICATIONS_PATH}/{publication_id}/quotes", json=payload
        )

    async def add_plan_point(self, publication_id: str, text: str) -> PlanAdded:
        """
        Дописать пункт в конец плана публикации
        """
        response = await self._send(
            "POST",
            f"{PUBLICATIONS_PATH}/{publication_id}/plan",
            expected=tuple(PLAN_REFUSALS),
            json={"text": text},
        )
        return PLAN_REFUSALS.get(response.status_code, PlanAdded.ADDED)

    async def create(self, title: str, text: str) -> str:
        """
        Создать заготовку поста с заголовком и текстом в HTML и вернуть её id
        """
        return await self._created(PUBLICATIONS_PATH, json={"title": title, "text": text})

    async def publication(self, publication_id: str) -> Publication | None:
        """
        Публикация или None, если её нет
        """
        return await self._found(PUBLICATION, f"{PUBLICATIONS_PATH}/{publication_id}")

    async def delete(self, publication_id: str) -> bool:
        """
        Удалить заготовку; повторное удаление сообщает, что её уже нет
        """
        return await self._bulk_delete(PUBLICATIONS_PATH, publication_id)
