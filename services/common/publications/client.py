"""
Адаптер HTTP API сервиса Publications для заготовок постов из других сервисов
"""

from collections.abc import Mapping, Sequence
from http import HTTPStatus
from typing import Any, Final
from uuid import UUID

import httpx
from pydantic import ValidationError

from services.common.files import StoredContent
from services.common.publications.contracts import (
    IllustrationRejectedError,
    PlanPointRejectedError,
    PublicationMaterials,
    PublicationNotFoundError,
    PublicationsUnavailableError,
    QuoteRejectedError,
)
from services.common.service_client import ServiceClient

__all__ = [
    "PUBLICATIONS_HTTP_TIMEOUT",
    "PUBLICATIONS_PATH",
    "PUBLICATIONS_UPLOAD_HTTP_TIMEOUT",
    "HttpPublications",
]

PUBLICATIONS_PATH: Final = "/publications"
# Бюджет одного запроса к Publications
PUBLICATIONS_HTTP_TIMEOUT: Final = 10
# Бюджет запроса с загрузкой картинки
PUBLICATIONS_UPLOAD_HTTP_TIMEOUT: Final = 30

# Ответы на загрузку картинки, которые не означают недоступность сервиса
ILLUSTRATION_REJECTIONS: Final = frozenset(
    {
        HTTPStatus.REQUEST_ENTITY_TOO_LARGE,
        HTTPStatus.UNSUPPORTED_MEDIA_TYPE,
        HTTPStatus.UNPROCESSABLE_ENTITY,
    }
)

# Ответы на пункт плана, которые не означают недоступность сервиса: план полон, пункт не принят
PLAN_POINT_REJECTIONS: Final = frozenset({HTTPStatus.CONFLICT, HTTPStatus.UNPROCESSABLE_ENTITY})


class HttpPublications(ServiceClient):
    """
    Создаёт заготовки публикаций, переносит в них картинки, цитаты и пункты плана, читает
    их материалы и сверяет, какие есть
    """

    service_name = "Publications"
    unavailable_error = PublicationsUnavailableError

    async def create_draft(
        self,
        title: str,
        plan: Sequence[str],
        source_key: str,
        text: str | None = None,
        source_type: str | None = None,
    ) -> UUID:
        """
        Создать заготовку с планом и текстом или получить уже созданную из того же источника
        """
        body: dict[str, Any] = {
            "title": title,
            "plan": [{"text": point} for point in plan],
            "source_key": source_key,
        }
        if text is not None:
            body["text"] = text
        if source_type is not None:
            body["source_type"] = source_type
        response = await self._send("POST", PUBLICATIONS_PATH, json=body)
        return self._created_id(response)

    async def add_illustration(
        self,
        publication_id: UUID,
        content: StoredContent,
        caption: str | None,
        source_key: str,
    ) -> None:
        """
        Добавить картинку в альбом заготовки; повтор с тем же источником её не дублирует

        Отклонённый файл — IllustrationRejectedError.
        """
        data = {"source_key": source_key} | ({"caption": caption} if caption else {})
        response = await self._send(
            "POST",
            f"{PUBLICATIONS_PATH}/{publication_id}/illustrations",
            files={"file": (content.path.name, await content.read(), content.content_type)},
            data=data,
            expected=ILLUSTRATION_REJECTIONS,
        )
        if response.status_code in ILLUSTRATION_REJECTIONS:
            raise IllustrationRejectedError(publication_id)

    async def add_quote(
        self, publication_id: UUID, text: str, source: str | None, source_key: str
    ) -> None:
        """
        Добавить цитату в заготовку; повтор с тем же источником её не дублирует

        Цитата, которую Publications не принял, — QuoteRejectedError.
        """
        response = await self._send(
            "POST",
            f"{PUBLICATIONS_PATH}/{publication_id}/quotes",
            json={"text": text, "source": source, "source_key": source_key},
            expected={HTTPStatus.UNPROCESSABLE_ENTITY},
        )
        if response.status_code == HTTPStatus.UNPROCESSABLE_ENTITY:
            raise QuoteRejectedError(publication_id)

    async def add_plan_point(self, publication_id: UUID, text: str) -> None:
        """
        Дописать пункт в конец плана; отклонённый пункт — PlanPointRejectedError
        """
        response = await self._send(
            "POST",
            f"{PUBLICATIONS_PATH}/{publication_id}/plan",
            json={"text": text},
            expected=PLAN_POINT_REJECTIONS,
        )
        if response.status_code in PLAN_POINT_REJECTIONS:
            raise PlanPointRejectedError(publication_id)

    async def existing(self, publication_ids: Sequence[UUID]) -> set[UUID]:
        """
        Вернуть те из заготовок, которые ещё есть
        """
        response = await self._send(
            "POST",
            f"{PUBLICATIONS_PATH}/existing",
            json=[str(publication_id) for publication_id in publication_ids],
        )
        try:
            return {UUID(publication_id) for publication_id in response.json()}
        except (ValueError, TypeError, AttributeError):
            raise self._malformed() from None

    async def set_source_types(self, types: Mapping[UUID, str]) -> int:
        """
        Сообщить типы источников публикаций и вернуть число изменённых
        """
        response = await self._send(
            "POST",
            f"{PUBLICATIONS_PATH}/source-types",
            json={str(publication_id): name for publication_id, name in types.items()},
        )
        try:
            return int(response.json()["changed"])
        except (KeyError, TypeError, ValueError):
            raise self._malformed() from None

    async def materials(self, publication_id: UUID) -> PublicationMaterials:
        """
        Прочитать источник, план, картинки и цитаты публикации

        Удалённая публикация — PublicationNotFoundError.
        """
        response = await self._found(f"{PUBLICATIONS_PATH}/{publication_id}", publication_id)
        try:
            return PublicationMaterials.model_validate_json(response.content)
        except ValidationError:
            raise self._malformed() from None

    async def illustration_content(self, illustration_id: UUID) -> bytes:
        """
        Скачать файл картинки; удалённая картинка — PublicationNotFoundError
        """
        path = f"{PUBLICATIONS_PATH}/illustrations/{illustration_id}/content"
        return (await self._found(path, illustration_id)).content

    async def _found(self, path: str, record_id: UUID) -> httpx.Response:
        """
        Прочитать запись Publications, отличив её отсутствие от недоступности сервиса
        """
        response = await self._send("GET", path, expected={HTTPStatus.NOT_FOUND})
        if response.status_code == HTTPStatus.NOT_FOUND:
            raise PublicationNotFoundError(record_id)
        return response

    def _created_id(self, response: httpx.Response) -> UUID:
        """
        UUID созданной заготовки из ответа; непонятный ответ — недоступность Publications
        """
        try:
            return UUID(response.json()["id"])
        except (KeyError, TypeError, ValueError, AttributeError):
            raise self._malformed() from None
