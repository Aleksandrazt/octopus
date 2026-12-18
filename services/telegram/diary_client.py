"""
Клиент дневника: последние записи, новая запись с фото, её чтение и удаление, записи «Спорт»
"""

from collections.abc import Mapping
from datetime import date
from typing import Any, Final
from uuid import UUID

from services.common.diary.client import (
    ENTRIES_PATH,
    TEMPLATES_PATH,
    DiaryEntryGoneError,
)
from services.common.diary.client import (
    HttpDiary as CommonHttpDiary,
)
from services.telegram.files import upload_name
from services.telegram.models import (
    DIARY_ENTRIES,
    DIARY_ENTRY,
    DIARY_TEMPLATES,
    TEMPLATE_ENTRIES,
    DiaryEntry,
    TemplateEntry,
)
from services.telegram.section_client import SectionClient
from services.telegram.workout import EXERCISES_FIELD

LIST_KIND: Final = "list"
# Колонки, по которым список упражнений узнаётся без названия типа: его можно переименовать
EXERCISE_COLUMNS: Final = frozenset({"name", "reps"})
UPLOAD_SECONDS: Final = 60
# Столько записей типа за день просматривается, чтобы дописать последнюю
DAY_ENTRIES_LIMIT: Final = 10


class HttpDiary(SectionClient, CommonHttpDiary):
    """
    Дневник через API сервиса Diary; сбои — ошибка раздела для ответа бота
    """

    service_name = "Дневник"

    async def add(self, day: date, text: str) -> str:
        """
        Добавить обычную запись за день и вернуть её id
        """
        return await self._create(day, None, text)

    async def attach(
        self, entry_id: str, content: bytes, content_type: str, caption: str | None
    ) -> bool:
        """
        Прикрепить фото или видео; такой же файл за день дневник не дублирует. False, если
        записи нет
        """
        try:
            await self.add_photo_content(
                entry_id, upload_name(content_type), content, content_type, caption, UPLOAD_SECONDS
            )
        except DiaryEntryGoneError:
            return False
        return True

    async def recent(self, limit: int) -> list[DiaryEntry]:
        """
        Последние записи, сначала новые
        """
        return await self._items(DIARY_ENTRIES, ENTRIES_PATH, {"limit": limit})

    async def entry(self, entry_id: str) -> DiaryEntry | None:
        """
        Запись или None, если её нет
        """
        return await self._found(DIARY_ENTRY, f"{ENTRIES_PATH}/{entry_id}")

    async def delete(self, entry_id: str) -> bool:
        """
        Удалить запись; повторное удаление сообщает, что её уже нет
        """
        return await self._bulk_delete(ENTRIES_PATH, entry_id)

    async def sport_template(self) -> str | None:
        """
        Тип записи со списком упражнений: поле exercises с колонками упражнения и повторов
        """
        templates = self._parsed(DIARY_TEMPLATES, await self._send("GET", TEMPLATES_PATH))
        for template in templates:
            for field in template.get("fields", []):
                columns = {column["id"] for column in field.get("columns") or []}
                if (
                    field.get("id") == EXERCISES_FIELD
                    and field.get("kind") == LIST_KIND
                    and EXERCISE_COLUMNS <= columns
                ):
                    return template["id_"]
        return None

    async def template_entries(self, day: date, template_id: str) -> list[TemplateEntry]:
        """
        Записи типа за день, сначала новые
        """
        params = {
            "date_from": day.isoformat(),
            "date_to": day.isoformat(),
            "template_id": template_id,
            "limit": DAY_ENTRIES_LIMIT,
        }
        return await self._items(TEMPLATE_ENTRIES, ENTRIES_PATH, params)

    async def template_history(self, template_id: str, limit: int) -> list[TemplateEntry]:
        """
        Последние записи типа за все дни, сначала новые
        """
        params = {"template_id": template_id, "limit": limit}
        return await self._items(TEMPLATE_ENTRIES, ENTRIES_PATH, params)

    async def add_template_entry(
        self, day: date, title: str, template_id: str, values: Mapping[str, Any]
    ) -> str:
        """
        Новая особая запись за день
        """
        return await self._create(day, title, "", template_id, values)

    async def save_values(self, entry: Mapping[str, Any], values: Mapping[str, Any]) -> None:
        """
        Заменить значения полей; заголовок и текст передаются заново, иначе PATCH их сотрёт
        """
        payload = {"title": entry.get("title"), "text": entry.get("text"), "values": dict(values)}
        await self._send("PATCH", f"{ENTRIES_PATH}/{entry['id_']}", json=payload)

    async def _create(
        self,
        day: date,
        title: str | None,
        text: str,
        template_id: str | None = None,
        values: Mapping[str, Any] | None = None,
    ) -> str:
        """
        Создать запись общим клиентом дневника; id типа или ответ не по контракту — ошибка
        раздела
        """
        try:
            template = UUID(template_id) if template_id else None
            return str(await self.create_entry(day, title, text, template, values))
        except (KeyError, TypeError, ValueError):
            raise self._malformed() from None
