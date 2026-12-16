"""
Адаптер HTTP API сервиса Publications для заготовок постов из трекера
"""

from collections.abc import Mapping, Sequence
from http import HTTPStatus
from pathlib import Path
from typing import Final
from uuid import UUID

from services.common.service_client import ServiceClient

PUBLICATIONS_PATH: Final = "/publications"
# Бюджет одного запроса к Publications, включая загрузку картинки
PUBLICATIONS_HTTP_TIMEOUT: Final = 30


class PublicationsUnavailableError(Exception):
    """
    Publications недоступен или отклонил запрос; заготовку можно создать позже
    """


class AlbumFullError(Exception):
    """
    В альбоме заготовки больше нет места для картинок
    """


class IllustrationRejectedError(Exception):
    """
    Publications не принял картинку: файл слишком большой или неподходящего формата
    """


class QuoteRejectedError(Exception):
    """
    Publications не принял цитату: например, она длиннее его лимита
    """


# Ответы на загрузку картинки, которые не означают недоступность сервиса
ILLUSTRATION_ERRORS: Final[Mapping[HTTPStatus, type[Exception]]] = {
    HTTPStatus.CONFLICT: AlbumFullError,
    HTTPStatus.REQUEST_ENTITY_TOO_LARGE: IllustrationRejectedError,
    HTTPStatus.UNSUPPORTED_MEDIA_TYPE: IllustrationRejectedError,
    HTTPStatus.UNPROCESSABLE_ENTITY: IllustrationRejectedError,
}


class HttpPublications(ServiceClient):
    """
    Создаёт заготовки публикаций и переносит в них картинки
    """

    service_name = "Publications"
    unavailable_error = PublicationsUnavailableError

    async def create_draft(self, title: str, plan: Sequence[str], source_key: str) -> UUID:
        """
        Создать заготовку с планом или получить уже созданную из того же источника
        """
        response = await self._send(
            "POST",
            PUBLICATIONS_PATH,
            json={
                "title": title,
                "plan": [{"text": point} for point in plan],
                "source_key": source_key,
            },
        )
        return UUID(response.json()["id"])

    async def add_illustration(
        self,
        publication_id: UUID,
        path: Path,
        content_type: str,
        caption: str | None,
        source_key: str,
    ) -> None:
        """
        Добавить картинку в альбом заготовки; повтор с тем же источником её не дублирует

        Полный альбом — AlbumFullError, отклонённый файл — IllustrationRejectedError.
        """
        data = {"source_key": source_key} | ({"caption": caption} if caption else {})
        with path.open("rb") as file:
            response = await self._send(
                "POST",
                f"{PUBLICATIONS_PATH}/{publication_id}/illustrations",
                files={"file": (path.name, file, content_type)},
                data=data,
                expected=ILLUSTRATION_ERRORS.keys(),
            )
        if error := ILLUSTRATION_ERRORS.get(HTTPStatus(response.status_code)):
            raise error(publication_id)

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
