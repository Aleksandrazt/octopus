"""
Адаптер чтения задач через REST API Битрикс24
"""

from collections.abc import Mapping
from dataclasses import dataclass, field
from http import HTTPStatus
from typing import Any, Final

import httpx
from pydantic import ValidationError

from services.common.errors import IntegrationError, transport_errors
from services.development.schema.bitrix import BitrixTask, BitrixTaskPage, TaskQuery

FIELDS: Final = ("ID", "TITLE", "DESCRIPTION", "STATUS", "DEADLINE", "CREATED_BY", "RESPONSIBLE_ID")
TASK_LIST_METHOD: Final = "tasks.task.list"
TASK_GET_METHOD: Final = "tasks.task.get"
TASK_NOT_FOUND: Final = "ERROR_TASK_NOT_FOUND"
WEBHOOK_SCHEME: Final = "https"
WEBHOOK_ROOT: Final = "rest"
# Путь вебхука: /rest/<ID пользователя>/<токен>
WEBHOOK_SEGMENTS: Final = 4
WEBHOOK_NOT_CONFIGURED: Final = "Не настроен входящий вебхук Битрикс24"
INVALID_RESPONSE: Final = "Битрикс24 вернул некорректный ответ"

type BitrixResponse = dict[str, Any]


class BitrixError(IntegrationError):
    """
    Ошибка интеграции с сообщением без данных вебхука
    """


def _webhook_segments(url: httpx.URL) -> list[str]:
    """
    Делит путь вебхука на сегменты без завершающего слэша
    """
    return url.path.rstrip("/").split("/")


def _is_valid_webhook(url: httpx.URL) -> bool:
    """
    Проверяет, что адрес похож на входящий вебхук пользователя без лишних частей
    """
    if url.scheme != WEBHOOK_SCHEME or not url.host:
        return False
    if url.userinfo or url.query or url.fragment:
        return False
    segments = _webhook_segments(url)
    if len(segments) != WEBHOOK_SEGMENTS:
        return False
    _, root, user_id, token = segments
    return root == WEBHOOK_ROOT and user_id.isascii() and user_id.isdigit() and bool(token)


def _webhook_owner_id(webhook: httpx.URL) -> int:
    """
    Возвращает ID пользователя, от имени которого работает вебхук
    """
    return int(_webhook_segments(webhook)[2])


@dataclass(frozen=True, slots=True)
class BitrixClient:
    """
    Читает задачи от имени владельца входящего вебхука
    """

    http: httpx.AsyncClient
    webhook_url: str = field(repr=False)

    async def fetch_page(self, query: TaskQuery) -> BitrixTaskPage:
        """
        Запрашивает страницу задач владельца вебхука с фильтрами срока
        """
        webhook = self.webhook()
        filters: dict[str, int | str] = {"RESPONSIBLE_ID": _webhook_owner_id(webhook)}
        if query.deadline_from:
            filters[">=DEADLINE"] = query.deadline_from.isoformat()
        if query.deadline_to:
            filters["<=DEADLINE"] = query.deadline_to.isoformat()
        data = await self.call(
            webhook,
            TASK_LIST_METHOD,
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
            raise BitrixError(
                HTTPStatus.BAD_GATEWAY, "Битрикс24 вернул некорректный список задач"
            ) from None
        if page.next_start is not None and page.next_start <= query.start:
            raise BitrixError(
                HTTPStatus.BAD_GATEWAY, "Битрикс24 вернул некорректное смещение страницы"
            )
        return page

    async def get(self, task_id: int) -> BitrixTask:
        """
        Читает карточку задачи по номеру
        """
        response, data = await self._post(
            self.webhook(), TASK_GET_METHOD, {"taskId": task_id, "select": FIELDS}
        )
        if data.get("error") == TASK_NOT_FOUND:
            raise BitrixError(HTTPStatus.NOT_FOUND, "Задача Битрикс24 не найдена")
        _ensure_success(response, data)
        try:
            return BitrixTask.model_validate(data["result"]["task"])
        except (KeyError, TypeError, ValidationError):
            raise BitrixError(
                HTTPStatus.BAD_GATEWAY, "Битрикс24 вернул некорректную карточку задачи"
            ) from None

    def webhook(self) -> httpx.URL:
        """
        Проверяет адрес входящего вебхука из настроек сервиса
        """
        try:
            url = httpx.URL(self.webhook_url)
        except httpx.InvalidURL:
            raise BitrixError(HTTPStatus.SERVICE_UNAVAILABLE, WEBHOOK_NOT_CONFIGURED) from None
        if not _is_valid_webhook(url):
            raise BitrixError(HTTPStatus.SERVICE_UNAVAILABLE, WEBHOOK_NOT_CONFIGURED)
        return url

    async def call(
        self, webhook: httpx.URL, method: str, arguments: Mapping[str, object]
    ) -> BitrixResponse:
        """
        Выполняет запрос к Битрикс24 и возвращает успешный ответ
        """
        response, data = await self._post(webhook, method, arguments)
        _ensure_success(response, data)
        return data

    async def _post(
        self, webhook: httpx.URL, method: str, arguments: Mapping[str, object]
    ) -> tuple[httpx.Response, BitrixResponse]:
        """
        Отправляет запрос и разбирает JSON без проверки прикладной ошибки
        """
        url = webhook.copy_with(path=f"{webhook.path.rstrip('/')}/{method}")
        with transport_errors(
            unavailable="Битрикс24 недоступен", timeout="Истекло время ожидания Битрикс24"
        ):
            response = await self.http.post(url, json=arguments)
        if (
            response.status_code == HTTPStatus.TOO_MANY_REQUESTS
            or response.status_code >= HTTPStatus.INTERNAL_SERVER_ERROR
        ):
            raise BitrixError(HTTPStatus.SERVICE_UNAVAILABLE, "Битрикс24 временно недоступен")
        try:
            data = response.json()
        except ValueError:
            raise BitrixError(HTTPStatus.BAD_GATEWAY, INVALID_RESPONSE) from None
        if not isinstance(data, dict):
            raise BitrixError(HTTPStatus.BAD_GATEWAY, INVALID_RESPONSE)
        return response, data


def _ensure_success(response: httpx.Response, data: BitrixResponse) -> None:
    """
    Отклоняет неуспешный HTTP-статус и ответ с ошибкой Битрикс24
    """
    if not response.is_success or "error" in data:
        raise BitrixError(HTTPStatus.BAD_GATEWAY, "Битрикс24 отклонил запрос задач")
