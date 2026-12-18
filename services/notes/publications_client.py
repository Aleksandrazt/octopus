"""
Адаптер HTTP API сервиса Publications для заготовок постов из записей
"""

from collections.abc import Sequence
from typing import Final
from uuid import UUID

from services.common.service_client import ServiceClient

PUBLICATIONS_PATH: Final = "/publications"
# Бюджет одного запроса к Publications
PUBLICATIONS_HTTP_TIMEOUT: Final = 10


class PublicationsUnavailableError(Exception):
    """
    Publications недоступен или отклонил запрос; заготовку можно создать позже
    """


class HttpPublications(ServiceClient):
    """
    Создаёт заготовки публикаций и сверяет, какие из них ещё есть
    """

    service_name = "Publications"
    unavailable_error = PublicationsUnavailableError

    async def create_draft(
        self, title: str, text: str, plan: Sequence[str], source_key: str
    ) -> UUID:
        """
        Создать заготовку с текстом и планом или получить уже созданную из того же источника
        """
        response = await self._send(
            "POST",
            PUBLICATIONS_PATH,
            json={
                "title": title,
                "text": text,
                "plan": [{"text": point} for point in plan],
                "source_key": source_key,
            },
        )
        return UUID(response.json()["id"])

    async def existing(self, publication_ids: Sequence[UUID]) -> set[UUID]:
        """
        Вернуть те из заготовок, которые ещё есть
        """
        response = await self._send(
            "POST",
            f"{PUBLICATIONS_PATH}/existing",
            json=[str(publication_id) for publication_id in publication_ids],
        )
        return {UUID(publication_id) for publication_id in response.json()}
