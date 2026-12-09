"""
Адаптер чтения задач через REST API Битрикс24
"""

from dataclasses import dataclass, field

import httpx
from pydantic import ValidationError

from services.development.schema.bitrix import BitrixTask, BitrixTaskPage, TaskQuery

FIELDS = ["ID", "TITLE", "DESCRIPTION", "STATUS", "DEADLINE", "CREATED_BY", "RESPONSIBLE_ID"]


class BitrixError(Exception):
    """
    Ошибка интеграции с сообщением без данных вебхука
    """

    def __init__(self, status: int, message: str):
        """
        Сохраняет состояние интеграции и текст для вызывающего сервиса
        """
        super().__init__(message)
        self.status = status


@dataclass(frozen=True)
class BitrixClient:
    """
    Читает задачи от имени владельца входящего вебхука
    """

    http: httpx.AsyncClient
    webhook_url: str = field(repr=False)

    async def fetch_page(self, query: TaskQuery) -> BitrixTaskPage:
        """
        Запрашивает страницу назначенных задач с фильтрами срока
        """
        webhook = self.webhook()
        responsible_id = int(webhook.path.rstrip("/").split("/")[-2])
        filters: dict[str, int | str] = {"RESPONSIBLE_ID": responsible_id}
        if query.deadline_from:
            filters[">=DEADLINE"] = query.deadline_from.isoformat()
        if query.deadline_to:
            filters["<=DEADLINE"] = query.deadline_to.isoformat()
        data = await self.call(
            webhook,
            "tasks.task.list",
            {
                "filter": filters,
                "order": {"ID": "asc"},
                "select": FIELDS,
                "start": query.start,
            },
        )
        try:
            page = BitrixTaskPage(items=data["result"]["tasks"], next_start=data.get("next"))
        except (KeyError, TypeError, ValidationError):
            raise BitrixError(502, "Битрикс24 вернул некорректный список задач") from None
        if page.next_start is not None and page.next_start <= query.start:
            raise BitrixError(502, "Битрикс24 вернул некорректное смещение страницы")
        return page

    async def get(self, task_id: int) -> BitrixTask:
        """
        Читает карточку задачи по номеру
        """
        data = await self.call(
            self.webhook(), "tasks.task.get", {"taskId": task_id, "select": FIELDS}
        )
        try:
            return BitrixTask.model_validate(data["result"]["task"])
        except (KeyError, TypeError, ValidationError):
            raise BitrixError(502, "Битрикс24 вернул некорректную карточку задачи") from None

    def webhook(self) -> httpx.URL:
        """
        Проверяет адрес входящего вебхука из настроек сервиса
        """
        try:
            url = httpx.URL(self.webhook_url)
        except httpx.InvalidURL:
            raise BitrixError(503, "Не настроен входящий вебхук Битрикс24") from None
        segments = url.path.rstrip("/").split("/")
        if (
            url.scheme != "https"
            or not url.host
            or url.userinfo
            or url.query
            or url.fragment
            or len(segments) != 4
            or segments[1] != "rest"
            or not segments[2].isascii()
            or not segments[2].isdigit()
            or not segments[3]
        ):
            raise BitrixError(503, "Не настроен входящий вебхук Битрикс24")
        return url

    async def call(self, webhook: httpx.URL, method: str, arguments: dict) -> dict:
        """
        Выполняет запрос к Битрикс24 и переводит ошибки транспорта и ответа
        """
        url = webhook.copy_with(path=f"{webhook.path.rstrip('/')}/{method}")
        try:
            response = await self.http.post(url, json=arguments)
        except httpx.TimeoutException:
            raise BitrixError(504, "Истекло время ожидания Битрикс24") from None
        except httpx.RequestError:
            raise BitrixError(503, "Битрикс24 недоступен") from None
        if response.status_code == 429 or response.status_code >= 500:
            raise BitrixError(503, "Битрикс24 временно недоступен")
        try:
            data = response.json()
        except ValueError:
            raise BitrixError(502, "Битрикс24 вернул некорректный ответ") from None
        if not isinstance(data, dict):
            raise BitrixError(502, "Битрикс24 вернул некорректный ответ")
        if method == "tasks.task.get" and data.get("error") == "ERROR_TASK_NOT_FOUND":
            raise BitrixError(404, "Задача Битрикс24 не найдена")
        if not response.is_success or "error" in data:
            raise BitrixError(502, "Битрикс24 отклонил запрос задач")
        return data
