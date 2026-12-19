"""
Адаптер маршрута прогресса ачивок раздела
"""

import httpx
from pydantic import TypeAdapter, ValidationError

from services.achievements.contracts import SourceAchievement, SourceUnavailableError
from services.common.achievements.routes import ACHIEVEMENTS_PATH
from services.common.achievements.schema import AchievementProgress
from services.common.service_client import ServiceClient

_PROGRESS = TypeAdapter(list[AchievementProgress])


class HttpAchievementSource(ServiceClient):
    """
    Получает ачивки раздела по его адресу
    """

    unavailable_error = SourceUnavailableError

    def __init__(self, http: httpx.AsyncClient, base_url: str, name: str) -> None:
        """
        Запомнить HTTP-клиент, адрес и имя раздела для сообщений об ошибках
        """
        super().__init__(http, base_url)
        self.service_name = name

    async def achievements(self) -> list[SourceAchievement]:
        """
        Ачивки раздела с прогрессом; непонятный ответ — SourceUnavailableError
        """
        response = await self._send("GET", ACHIEVEMENTS_PATH)
        try:
            items = _PROGRESS.validate_json(response.content)
        except ValidationError:
            raise self._malformed() from None
        return [SourceAchievement(**item.model_dump()) for item in items]
