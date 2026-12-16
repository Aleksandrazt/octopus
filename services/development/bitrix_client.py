"""
Адаптер чтения задач через REST API Битрикс24
"""

import logging
from collections.abc import Mapping
from dataclasses import dataclass, field
from http import HTTPStatus
from typing import Any, Final

import httpx
from pydantic import ValidationError

from services.common.constant.enums import SortDirection
from services.common.errors import IntegrationError, transport_errors
from services.development.schema.bitrix import (
    BitrixComment,
    BitrixCommentList,
    BitrixGroup,
    BitrixGroupList,
    BitrixGroupSummary,
    BitrixTask,
    BitrixTaskBoard,
    BitrixTaskPage,
    TaskQuery,
    TaskRole,
    TaskSortField,
)

logger = logging.getLogger(__name__)

FIELDS: Final = (
    "ID",
    "TITLE",
    "DESCRIPTION",
    "STATUS",
    "PRIORITY",
    "DEADLINE",
    "CREATED_DATE",
    "CHANGED_DATE",
    "CREATED_BY",
    "RESPONSIBLE_ID",
    "GROUP_ID",
)
TASK_LIST_METHOD: Final = "tasks.task.list"
TASK_GET_METHOD: Final = "tasks.task.get"
COMMENT_LIST_METHOD: Final = "task.commentitem.getlist"
USER_GROUPS_METHOD: Final = "sonet_group.user.groups"
ROLE_FILTERS: Final = {
    TaskRole.RESPONSIBLE: "RESPONSIBLE_ID",
    TaskRole.ACCOMPLICE: "ACCOMPLICE",
    TaskRole.AUDITOR: "AUDITOR",
    TaskRole.CREATOR: "CREATED_BY",
}
SORT_FIELDS: Final = {
    TaskSortField.ID: "ID",
    TaskSortField.DEADLINE: "DEADLINE",
    TaskSortField.PRIORITY: "PRIORITY",
    TaskSortField.CHANGED: "CHANGED_DATE",
}
# Доска собирает выборку целиком, но не больше этого числа задач (10 страниц Битрикс24)
BOARD_LIMIT: Final = 500
NO_GROUP_NAME: Final = "Без проекта"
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
        Запрашивает страницу задач владельца вебхука с фильтрами и сортировкой
        """
        webhook = self.webhook()
        data = await self.call(
            webhook,
            TASK_LIST_METHOD,
            {
                "filter": _task_filter(query, _webhook_owner_id(webhook)),
                "order": _task_order(query),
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

    async def fetch_board(self, query: TaskQuery) -> BitrixTaskBoard:
        """
        Собирает всю выборку постранично до лимита и раскладывает задачи по проектам
        """
        items: list[BitrixTask] = []
        start: int | None = query.start
        while start is not None and len(items) < BOARD_LIMIT:
            try:
                page = await self.fetch_page(query.model_copy(update={"start": start}))
            except BitrixError:
                # Без первой страницы показывать нечего; дальше отдаём собранное
                # с пометкой об обрезке, например при лимите запросов Битрикс24
                if not items:
                    raise
                logger.warning("Сборка доски задач Битрикс24 прервана на смещении %s", start)
                break
            items.extend(page.items)
            start = page.next_start
        truncated = start is not None or len(items) > BOARD_LIMIT
        items = items[:BOARD_LIMIT]
        return BitrixTaskBoard(items=items, groups=_group_summary(items), truncated=truncated)

    async def groups(self) -> BitrixGroupList:
        """
        Возвращает проекты Битрикс24, где состоит владелец вебхука
        """
        data = await self.call(self.webhook(), USER_GROUPS_METHOD, {})
        try:
            groups = [BitrixGroup.model_validate(item) for item in data["result"]]
        except (KeyError, TypeError, ValidationError):
            raise BitrixError(
                HTTPStatus.BAD_GATEWAY, "Битрикс24 вернул некорректный список проектов"
            ) from None
        members = [group for group in groups if group.is_member]
        return BitrixGroupList(items=sorted(members, key=lambda group: group.name.casefold()))

    async def comments(self, task_id: int) -> BitrixCommentList:
        """
        Читает комментарии задачи в порядке публикации
        """
        response, data = await self._post(
            self.webhook(),
            COMMENT_LIST_METHOD,
            {"TASKID": task_id, "ORDER": {"POST_DATE": "asc"}},
        )
        if data.get("error") == TASK_NOT_FOUND:
            raise BitrixError(HTTPStatus.NOT_FOUND, "Задача Битрикс24 не найдена")
        _ensure_success(response, data)
        try:
            items = [BitrixComment.model_validate(item) for item in data["result"]]
        except (KeyError, TypeError, ValidationError):
            raise BitrixError(
                HTTPStatus.BAD_GATEWAY, "Битрикс24 вернул некорректные комментарии"
            ) from None
        return BitrixCommentList(items=items)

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


def _task_filter(query: TaskQuery, owner_id: int) -> dict[str, object]:
    """
    Формирует фильтр tasks.task.list по роли владельца вебхука, статусу, проекту и сроку
    """
    filters: dict[str, object] = {ROLE_FILTERS[query.role]: owner_id}
    if query.status:
        filters["STATUS"] = list(query.status)
    if query.group_id is not None:
        filters["GROUP_ID"] = query.group_id
    if query.deadline_from:
        filters[">=DEADLINE"] = query.deadline_from.isoformat()
    if query.deadline_to:
        filters["<=DEADLINE"] = query.deadline_to.isoformat()
    return filters


def _task_order(query: TaskQuery) -> dict[str, str]:
    """
    Формирует порядок выдачи с ID последним ключом для устойчивой пагинации
    """
    direction = "desc" if query.direction == SortDirection.DESC else "asc"
    order = {SORT_FIELDS[query.sort_by]: direction}
    order.setdefault("ID", "asc")
    return order


def _group_summary(items: list[BitrixTask]) -> list[BitrixGroupSummary]:
    """
    Считает задачи по проектам: сначала именованные проекты по алфавиту, затем без проекта
    """
    counts: dict[int | None, BitrixGroupSummary] = {}
    for task in items:
        group_id = task.group.id if task.group else task.group_id
        name = task.group.name if task.group and task.group.name else None
        summary = counts.get(group_id)
        if summary is None:
            fallback = NO_GROUP_NAME if group_id is None else f"Проект {group_id}"
            counts[group_id] = BitrixGroupSummary(id=group_id, name=name or fallback, count=1)
        else:
            summary.count += 1
    return sorted(counts.values(), key=lambda group: (group.id is None, group.name.casefold()))


def _ensure_success(response: httpx.Response, data: BitrixResponse) -> None:
    """
    Отклоняет неуспешный HTTP-статус и ответ с ошибкой Битрикс24
    """
    if not response.is_success or "error" in data:
        raise BitrixError(HTTPStatus.BAD_GATEWAY, "Битрикс24 отклонил запрос задач")
