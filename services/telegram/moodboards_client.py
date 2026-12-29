"""
Клиент мудбордов: папки, картинки папки, новый мудборд из фото и удаление
"""

from http import HTTPStatus
from typing import Final

from services.telegram.contracts import AddedMoodboard
from services.telegram.files import DEFAULT_TYPE, upload_name
from services.telegram.models import (
    ADDED_MOODBOARD,
    MOODBOARD_OVERVIEW,
    MOODBOARD_PAGE,
    Moodboard,
    MoodboardOverview,
)
from services.telegram.section_client import SectionClient

BOARDS_PATH: Final = "/moodboards/boards"
FOLDERS_PATH: Final = "/moodboards/folders"
# Больше записей за запрос сервис не отдаёт
PAGE_LIMIT: Final = 100
UPLOAD_SECONDS: Final = 60


class HttpMoodboards(SectionClient):
    """
    Мудборды через API сервиса Moodboards
    """

    service_name = "Раздел «Мудборды»"

    async def overview(self) -> MoodboardOverview:
        """
        Папки по порядку и число мудбордов без папки
        """
        return self._parsed(MOODBOARD_OVERVIEW, await self._send("GET", FOLDERS_PATH))

    async def boards(self, folder_id: str | None, skip: int, limit: int) -> list[Moodboard]:
        """
        Мудборды папки или без папки по порядку, начиная с номера skip
        """
        where = {"folder_id": folder_id} if folder_id else {"unfiled": "true"}
        params = {**where, "sort_by": "position", "direction": "asc", "limit": PAGE_LIMIT}
        found: list[Moodboard] = []
        while len(found) < skip + limit:
            page = self._parsed(MOODBOARD_PAGE, await self._send("GET", BOARDS_PATH, params=params))
            found += page["items"]
            cursor = page.get("next_cursor")
            if not cursor:
                break
            params = {**params, "cursor": cursor}
        return found[skip : skip + limit]

    async def image(self, board_id: str) -> tuple[bytes, str]:
        """
        Картинка мудборда и её тип
        """
        response = await self._send("GET", f"{BOARDS_PATH}/{board_id}/content")
        return response.content, response.headers.get("content-type", DEFAULT_TYPE)

    async def add(
        self, title: str, notes: str, folder_id: str | None, content: bytes, content_type: str
    ) -> AddedMoodboard | None:
        """
        Добавить мудборд в конец папки; None, если папки нет

        Картинку, которая уже есть, сервис второй раз не сохраняет и отвечает её мудбордом.
        """
        response = await self._send(
            "POST",
            BOARDS_PATH,
            expected=(HTTPStatus.NOT_FOUND,),
            files={"file": (upload_name(content_type), content, content_type)},
            data={"title": title, "notes": notes} | ({"folder_id": folder_id} if folder_id else {}),
            timeout=UPLOAD_SECONDS,
        )
        if response.status_code == HTTPStatus.NOT_FOUND:
            return None
        added = self._parsed(ADDED_MOODBOARD, response)
        return AddedMoodboard(added["id"], added.get("duplicate", False))

    async def delete(self, board_id: str) -> bool:
        """
        Удалить мудборд; повторное удаление сообщает, что его уже нет
        """
        return await self._bulk_delete(BOARDS_PATH, board_id)
