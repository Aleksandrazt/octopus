"""
Адаптер HTTP API сервиса Diary для сервисов, которые пишут в дневник
"""

from collections.abc import Mapping, Sequence
from datetime import date
from http import HTTPStatus
from typing import Final
from uuid import UUID

from services.common.service_client import ServiceClient

ENTRIES_PATH: Final = "/diary/entries"
TEMPLATES_PATH: Final = "/diary/templates"
# Тип записи «Цитата» показывает текст записи цитатой, а текстовые поля — подписью к ней
QUOTE_DISPLAY: Final = "quote"
QUOTE_AUTHOR_FIELD: Final = "author"
QUOTE_SOURCE_FIELD: Final = "source"
TEXT_FIELD_KIND: Final = "text"
# Служебный тип «Ачивка»: его записи не засчитываются в ачивки дневника, раздел — в поле
ACHIEVEMENT_SECTION_FIELD: Final = "section"
# Бюджет одного запроса к Diary, включая загрузку изображения
DIARY_HTTP_TIMEOUT: Final = 30


class DiaryUnavailableError(Exception):
    """
    Diary недоступен или отклонил запрос; запись можно повторить позже
    """


class DiaryEntryGoneError(LookupError):
    """
    Запись дневника, которую дополняли или проверяли, удалена
    """


class HttpDiary(ServiceClient):
    """
    Создаёт записи дневника и прикрепляет к ним изображения
    """

    service_name = "Diary"
    unavailable_error = DiaryUnavailableError

    async def create_entry(
        self,
        entry_date: date,
        title: str | None,
        text: str,
        template_id: UUID | None = None,
        values: Mapping[str, str] | None = None,
    ) -> UUID:
        """
        Создать запись за дату, обычную или по типу записи, и вернуть её UUID
        """
        body: dict[str, object] = {"entry_date": entry_date.isoformat(), "text": text}
        if title is not None:
            body["title"] = title
        if template_id is not None:
            body |= {"template_id": str(template_id), "values": dict(values or {})}
        response = await self._send("POST", ENTRIES_PATH, json=body)
        return UUID(response.json()["id"])

    async def quote_template(self) -> UUID | None:
        """
        Найти тип записи «Цитата» с текстовыми полями автора и источника

        Тип ищется по виду показа и полям, а не по названию: его можно переименовать.
        None — такого типа в дневнике нет.
        """
        response = await self._send("GET", TEMPLATES_PATH)
        needed = {QUOTE_AUTHOR_FIELD, QUOTE_SOURCE_FIELD}
        for template in response.json():
            text_fields = {
                field["id"] for field in template["fields"] if field["kind"] == TEXT_FIELD_KIND
            }
            if template["display"] == QUOTE_DISPLAY and needed <= text_fields:
                return UUID(template["id_"])
        return None

    async def achievement_template(self) -> UUID | None:
        """
        Найти тип записи «Ачивка»: не засчитывается как активность и с текстовым полем раздела

        Тип ищется по признаку и полям, а не по названию: его можно переименовать.
        None — такого типа в дневнике нет.
        """
        response = await self._send("GET", TEMPLATES_PATH)
        for template in response.json():
            text_fields = {
                field["id"] for field in template["fields"] if field["kind"] == TEXT_FIELD_KIND
            }
            if not template.get("counts_as_activity", True) and (
                ACHIEVEMENT_SECTION_FIELD in text_fields
            ):
                return UUID(template["id_"])
        return None

    async def existing_entries(self, entry_ids: Sequence[UUID]) -> set[UUID]:
        """
        Вернуть те из записей, которые ещё есть в дневнике
        """
        response = await self._send(
            "POST", f"{ENTRIES_PATH}/existing", json=[str(entry_id) for entry_id in entry_ids]
        )
        return {UUID(entry_id) for entry_id in response.json()}

    async def add_photo_content(
        self,
        entry_id: UUID | str,
        file_name: str,
        content: bytes,
        content_type: str,
        caption: str | None,
        timeout: float | None = None,
    ) -> None:
        """
        Прикрепить изображение или видео из памяти; такой же файл в этом дне Diary не дублирует

        timeout — бюджет загрузки, если он больше обычного; None — бюджет HTTP-клиента.
        """
        budget = {"timeout": timeout} if timeout is not None else {}
        response = await self._send(
            "POST",
            f"{ENTRIES_PATH}/{entry_id}/photos",
            files={"file": (file_name, content, content_type)},
            data={"caption": caption} if caption else None,
            expected={HTTPStatus.NOT_FOUND},
            **budget,
        )
        if response.status_code == HTTPStatus.NOT_FOUND:
            raise DiaryEntryGoneError(entry_id)
