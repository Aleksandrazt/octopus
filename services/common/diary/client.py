"""
Адаптер HTTP API сервиса Diary для сервисов, которые пишут в дневник
"""

from collections.abc import Sequence
from datetime import date
from http import HTTPStatus
from pathlib import Path
from typing import Final
from uuid import UUID

from services.common.service_client import ServiceClient

ENTRIES_PATH: Final = "/diary/entries"
# Бюджет одного запроса к Diary, включая загрузку изображения
DIARY_HTTP_TIMEOUT: Final = 30


class DiaryUnavailableError(Exception):
    """
    Diary недоступен или отклонил запрос; запись можно повторить позже
    """


class DiaryEntryGoneError(LookupError):
    """
    Запись дневника, к которой прикреплялись изображения, удалена
    """


class HttpDiary(ServiceClient):
    """
    Создаёт записи дневника и прикрепляет к ним изображения
    """

    service_name = "Diary"
    unavailable_error = DiaryUnavailableError

    async def create_entry(self, entry_date: date, title: str, text: str) -> UUID:
        """
        Создать обычную запись за дату и вернуть её UUID
        """
        response = await self._send(
            "POST",
            ENTRIES_PATH,
            json={"entry_date": entry_date.isoformat(), "title": title, "text": text},
        )
        return UUID(response.json()["id"])

    async def existing_entries(self, entry_ids: Sequence[UUID]) -> set[UUID]:
        """
        Вернуть те из записей, которые ещё есть в дневнике
        """
        response = await self._send(
            "POST", f"{ENTRIES_PATH}/existing", json=[str(entry_id) for entry_id in entry_ids]
        )
        return {UUID(entry_id) for entry_id in response.json()}

    async def add_photo(
        self, entry_id: UUID, path: Path, content_type: str, caption: str | None
    ) -> None:
        """
        Прикрепить изображение к записи; такой же файл в этом дне Diary не дублирует
        """
        with path.open("rb") as file:
            response = await self._send(
                "POST",
                f"{ENTRIES_PATH}/{entry_id}/photos",
                files={"file": (path.name, file, content_type)},
                data={"caption": caption} if caption else None,
                expected={HTTPStatus.NOT_FOUND},
            )
        if response.status_code == HTTPStatus.NOT_FOUND:
            raise DiaryEntryGoneError(entry_id)
