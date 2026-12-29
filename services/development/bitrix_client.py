"""
Адаптер чтения задач через REST API Битрикс24
"""

import logging
from collections.abc import AsyncGenerator, Mapping
from contextlib import aclosing
from dataclasses import dataclass
from http import HTTPStatus
from typing import Any, Final

import httpx
from pydantic import BaseModel, Field, ValidationError

from services.common.constant.enums import SortDirection
from services.common.errors import (
    IntegrationNotConfigured,
    IntegrationNotFound,
    IntegrationRejected,
    IntegrationUnavailable,
    transport_errors,
)
from services.common.secrets import SecretSource
from services.development.bitrix_models import (
    BitrixComment,
    BitrixFile,
    BitrixGroup,
    BitrixTask,
    FileContent,
    PlanStage,
    TaskPage,
)
from services.development.config import BITRIX_WEBHOOK_SECRET
from services.development.enums import TaskRole, TaskSortField
from services.development.schema.bitrix import TaskQuery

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
    "TAGS",
    "CHAT_ID",
)
TASK_LIST_METHOD: Final = "tasks.task.list"
TASK_GET_METHOD: Final = "tasks.task.get"
COMMENT_LIST_METHOD: Final = "task.commentitem.getlist"
# Задачи нового формата хранят комментарии в чате задачи
CHAT_MESSAGES_METHOD: Final = "im.dialog.messages.get"
CHAT_PAGE_SIZE: Final = 50
# Не больше 10 страниц чата на одну задачу
CHAT_MESSAGE_LIMIT: Final = 500
# Автор 0 — системные сообщения чата о смене статуса, срока и участников
SYSTEM_AUTHOR_ID: Final = 0
INSUFFICIENT_SCOPE: Final = "insufficient_scope"
SCOPE_MISSING_CODE: Final = "bitrix_scope_missing"
CHAT_SCOPE_MISSING: Final = (
    "Вебхуку не хватает права «Чат и уведомления (im)»: без него не читаются комментарии "
    "задач, которые Битрикс24 хранит в чате задачи"
)
# Ссылки urlShow и urlDownload из сообщений работают только с сессией браузера,
# а этот метод выдаёт ссылку для вебхука с тем же правом im
FILE_DOWNLOAD_METHOD: Final = "im.v2.File.download"
FILE_NOT_FOUND: Final = "FILE_NOT_FOUND"
FILE_CHUNK_BYTES: Final = 64 * 1024
FILE_NOT_FOUND_MESSAGE: Final = "Файл Битрикс24 не найден или недоступен"
FILE_REJECTED: Final = "Битрикс24 не отдал файл"
UNAVAILABLE: Final = "Битрикс24 недоступен"
TIMED_OUT: Final = "Истекло время ожидания Битрикс24"
PLAN_STAGES_METHOD: Final = "task.stages.get"
# Вместо номера проекта: колонки личного плана, а не доски проекта
PERSONAL_PLAN_ID: Final = 0
COMPLETED_STATUS: Final = 5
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
TASK_NOT_FOUND: Final = "ERROR_TASK_NOT_FOUND"
TASK_NOT_FOUND_MESSAGE: Final = "Задача Битрикс24 не найдена"
WEBHOOK_SCHEME: Final = "https"
WEBHOOK_ROOT: Final = "rest"
# Путь вебхука: /rest/<ID пользователя>/<токен>
WEBHOOK_SEGMENTS: Final = 4
WEBHOOK_NOT_CONFIGURED: Final = "Не настроен входящий вебхук Битрикс24"
NOT_CONFIGURED_CODE: Final = "bitrix_not_configured"
INVALID_RESPONSE: Final = "Битрикс24 вернул некорректный ответ"

type BitrixResponse = dict[str, Any]


class _TaskList(BaseModel):
    """
    Разбор ответа tasks.task.list: задачи и смещение следующей страницы
    """

    items: list[BitrixTask]
    next_start: int | None = Field(None, ge=0)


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
    # Вебхук читается при каждом запросе: замена в Credentials не требует перезапуска
    webhook_source: SecretSource

    async def fetch_page(self, query: TaskQuery) -> TaskPage:
        """
        Запрашивает страницу задач владельца вебхука с фильтрами и сортировкой
        """
        webhook = await self.webhook()
        filters = _task_filter(query, _webhook_owner_id(webhook))
        return await self._task_page(webhook, filters, _task_order(query), query.start)

    async def owner_id(self) -> int:
        """
        Возвращает ID пользователя Битрикс24, от имени которого читаются задачи
        """
        return _webhook_owner_id(await self.webhook())

    async def plan_stages(self) -> list[PlanStage]:
        """
        Читает колонки личного плана владельца вебхука
        """
        data = await self.call(
            await self.webhook(), PLAN_STAGES_METHOD, {"entityId": PERSONAL_PLAN_ID}
        )
        try:
            result = data["result"] or []
            items = result.values() if isinstance(result, dict) else result
            return [PlanStage.model_validate(item) for item in items]
        except (KeyError, TypeError, ValidationError):
            raise IntegrationRejected("Битрикс24 вернул некорректный личный план") from None

    async def plan_page(self, stage_id: int, start: int) -> TaskPage:
        """
        Запрашивает страницу незавершённых задач колонки личного плана по сроку
        """
        webhook = await self.webhook()
        # STAGES_ID — колонка личного плана; похожее поле STAGE_ID относится к доске проекта
        filters = {
            "STAGES_ID": stage_id,
            "MEMBER": _webhook_owner_id(webhook),
            "!STATUS": COMPLETED_STATUS,
        }
        return await self._task_page(webhook, filters, {"DEADLINE": "asc", "ID": "asc"}, start)

    async def _task_page(
        self,
        webhook: httpx.URL,
        filters: Mapping[str, object],
        order: Mapping[str, str],
        start: int,
    ) -> TaskPage:
        """
        Запрашивает страницу tasks.task.list и проверяет смещение следующей
        """
        data = await self.call(
            webhook,
            TASK_LIST_METHOD,
            {"filter": filters, "order": order, "select": FIELDS, "start": start},
        )
        try:
            page = _TaskList(items=data["result"]["tasks"], next_start=data.get("next"))
        except (KeyError, TypeError, ValidationError):
            raise IntegrationRejected("Битрикс24 вернул некорректный список задач") from None
        if page.next_start is not None and page.next_start <= start:
            raise IntegrationRejected("Битрикс24 вернул некорректное смещение страницы")
        return TaskPage(items=page.items, next_start=page.next_start)

    async def groups(self) -> list[BitrixGroup]:
        """
        Возвращает проекты Битрикс24 владельца вебхука вместе с заявками и приглашениями
        """
        data = await self.call(await self.webhook(), USER_GROUPS_METHOD, {})
        try:
            groups = [BitrixGroup.model_validate(item) for item in data["result"]]
        except (KeyError, TypeError, ValidationError):
            raise IntegrationRejected("Битрикс24 вернул некорректный список проектов") from None
        return groups

    async def comments(self, task_id: int) -> list[BitrixComment]:
        """
        Читает комментарии задачи в порядке публикации: из чата задачи, а без него — из ленты
        """
        task = await self.get(task_id)
        if task.chat_id:
            items = await self._chat_comments(await self.webhook(), task.chat_id)
            if items:
                return items
        return await self._legacy_comments(task_id)

    async def _chat_comments(self, webhook: httpx.URL, chat_id: int) -> list[BitrixComment]:
        """
        Читает сообщения людей из чата задачи страницами от новых к старым
        """
        messages: dict[int, BitrixComment] = {}
        last_id: int | None = None
        while len(messages) < CHAT_MESSAGE_LIMIT:
            arguments: dict[str, object] = {"DIALOG_ID": f"chat{chat_id}", "LIMIT": CHAT_PAGE_SIZE}
            if last_id is not None:
                arguments["LAST_ID"] = last_id
            response, data = await self._post(webhook, CHAT_MESSAGES_METHOD, arguments)
            _ensure_chat_scope(data)
            _ensure_success(response, data)
            try:
                page = data["result"]["messages"]
                names = {
                    int(user["id"]): user.get("name") or ""
                    for user in data["result"].get("users", [])
                }
                files = _files_by_id(data["result"].get("files"))
                # Курсор следующей страницы — самый старый id; нечисловые id не мешают
                ids = [
                    int(m["id"]) for m in page if isinstance(m, dict) and str(m.get("id")).isdigit()
                ]
            except (KeyError, TypeError, ValueError, AttributeError, ValidationError):
                raise IntegrationRejected(
                    "Битрикс24 вернул некорректные сообщения чата задачи"
                ) from None
            for message in page:
                comment = _safe_chat_comment(message, names, files)
                if comment is not None:
                    messages[comment.id] = comment
            if len(page) < CHAT_PAGE_SIZE or not ids:
                break
            last_id = min(ids)
        return sorted(messages.values(), key=lambda comment: comment.id)

    async def file(self, file_id: int) -> FileContent:
        """
        Открывает файл из чата задачи и читает его первую часть, чтобы сбой был виден до ответа
        """
        response, data = await self._post(
            await self.webhook(), FILE_DOWNLOAD_METHOD, {"fileId": file_id}
        )
        _ensure_chat_scope(data)
        if data.get("error") == FILE_NOT_FOUND:
            raise IntegrationNotFound(FILE_NOT_FOUND_MESSAGE)
        _ensure_success(response, data)
        chunks = self._download(_download_url(data))
        return FileContent(head=await anext(chunks, b""), rest=chunks)

    async def _download(self, url: httpx.URL) -> AsyncGenerator[bytes]:
        """
        Читает файл частями; соединение закрывается вместе с генератором
        """
        with transport_errors(unavailable=UNAVAILABLE, timeout=TIMED_OUT):
            # Облачный Битрикс24 может переадресовать на файловое хранилище
            async with self.http.stream("GET", url, follow_redirects=True) as response:
                if not response.is_success:
                    raise IntegrationRejected(FILE_REJECTED)
                async with aclosing(response.aiter_bytes(FILE_CHUNK_BYTES)) as chunks:
                    async for chunk in chunks:
                        yield chunk

    async def _legacy_comments(self, task_id: int) -> list[BitrixComment]:
        """
        Читает комментарии задачи старого формата из ленты задачи
        """
        response, data = await self._post(
            await self.webhook(),
            COMMENT_LIST_METHOD,
            {"TASKID": task_id, "ORDER": {"POST_DATE": "asc"}},
        )
        if data.get("error") == TASK_NOT_FOUND:
            raise IntegrationNotFound(TASK_NOT_FOUND_MESSAGE)
        _ensure_success(response, data)
        try:
            return [BitrixComment.model_validate(item) for item in data["result"]]
        except (KeyError, TypeError, ValidationError):
            raise IntegrationRejected("Битрикс24 вернул некорректные комментарии") from None

    async def get(self, task_id: int) -> BitrixTask:
        """
        Читает карточку задачи по номеру
        """
        response, data = await self._post(
            await self.webhook(), TASK_GET_METHOD, {"taskId": task_id, "select": FIELDS}
        )
        if data.get("error") == TASK_NOT_FOUND:
            raise IntegrationNotFound(TASK_NOT_FOUND_MESSAGE)
        _ensure_success(response, data)
        if _missing_task(data.get("result")):
            raise IntegrationNotFound(TASK_NOT_FOUND_MESSAGE)
        try:
            return BitrixTask.model_validate(data["result"]["task"])
        except (KeyError, TypeError, ValidationError):
            raise IntegrationRejected("Битрикс24 вернул некорректную карточку задачи") from None

    async def webhook(self) -> httpx.URL:
        """
        Берёт адрес входящего вебхука из записи bitrix.webhook_url и проверяет его
        """
        webhook_url = (await self.webhook_source.get(BITRIX_WEBHOOK_SECRET) or "").strip()
        try:
            url = httpx.URL(webhook_url)
        except httpx.InvalidURL:
            raise IntegrationNotConfigured(WEBHOOK_NOT_CONFIGURED, NOT_CONFIGURED_CODE) from None
        if not _is_valid_webhook(url):
            raise IntegrationNotConfigured(WEBHOOK_NOT_CONFIGURED, NOT_CONFIGURED_CODE)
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
        with transport_errors(unavailable=UNAVAILABLE, timeout=TIMED_OUT):
            response = await self.http.post(url, json=arguments)
        if (
            response.status_code == HTTPStatus.TOO_MANY_REQUESTS
            or response.status_code >= HTTPStatus.INTERNAL_SERVER_ERROR
        ):
            raise IntegrationUnavailable("Битрикс24 временно недоступен")
        try:
            data = response.json()
        except ValueError:
            raise IntegrationRejected(INVALID_RESPONSE) from None
        if not isinstance(data, dict):
            raise IntegrationRejected(INVALID_RESPONSE)
        return response, data


def _ensure_chat_scope(data: BitrixResponse) -> None:
    """
    Объясняет отказ, когда вебхуку не выдано право на чат
    """
    if data.get("error") == INSUFFICIENT_SCOPE:
        raise IntegrationNotConfigured(CHAT_SCOPE_MISSING, SCOPE_MISSING_CODE)


def _download_url(data: BitrixResponse) -> httpx.URL:
    """
    Достаёт ссылку на скачивание; в ней токен вебхука, поэтому наружу она не передаётся
    """
    try:
        url = httpx.URL(data["result"]["downloadUrl"])
    except (KeyError, TypeError, httpx.InvalidURL):
        raise IntegrationRejected(INVALID_RESPONSE) from None
    if url.scheme != WEBHOOK_SCHEME:
        raise IntegrationRejected(INVALID_RESPONSE)
    return url


def _missing_task(result: Any) -> bool:
    """
    Распознаёт успешный ответ без карточки: так Битрикс24 отвечает на чужую или удалённую задачу
    """
    return not result or (isinstance(result, dict) and not result.get("task"))


def _files_by_id(files: Any) -> dict[str, Mapping[str, Any]]:
    """
    Приводит файлы чата к словарю по id: Битрикс24 отдаёт и список, и словарь
    """
    items = files.values() if isinstance(files, dict) else files or []
    return {str(item["id"]): item for item in items if isinstance(item, dict) and "id" in item}


def _safe_chat_comment(
    message: Any, names: Mapping[int, str], files: Mapping[str, Mapping[str, Any]]
) -> BitrixComment | None:
    """
    Разбирает сообщение чата; непонятное сообщение пропускает, чтобы показать остальные
    """
    try:
        return _chat_comment(message, names, files)
    except (KeyError, TypeError, ValueError, AttributeError, ValidationError):
        logger.warning("Пропущено сообщение чата задачи Битрикс24 в неизвестном формате")
        return None


def _safe_file(item: Mapping[str, Any]) -> BitrixFile | None:
    """
    Разбирает вложение; непонятное пропускает, чтобы не потерять текст комментария
    """
    try:
        return BitrixFile.model_validate(item)
    except ValidationError:
        logger.warning("Пропущено вложение Битрикс24 в неизвестном формате")
        return None


def _chat_comment(
    message: Mapping[str, Any], names: Mapping[int, str], files: Mapping[str, Mapping[str, Any]]
) -> BitrixComment | None:
    """
    Превращает сообщение чата задачи в комментарий; системные сообщения пропускает
    """
    author_id = int(message.get("author_id") or SYSTEM_AUTHOR_ID)
    if author_id == SYSTEM_AUTHOR_ID:
        return None
    params = message.get("params") or {}
    attached = [
        _safe_file(files[str(file_id)])
        for file_id in (params.get("FILE_ID") or [] if isinstance(params, dict) else [])
        if str(file_id) in files
    ]
    return BitrixComment.model_validate(
        {
            "ID": message["id"],
            "AUTHOR_ID": author_id,
            "AUTHOR_NAME": names.get(author_id, ""),
            "POST_DATE": message.get("date") or "",
            "POST_MESSAGE": message.get("text") or "",
            "FILES": [file for file in attached if file is not None],
        }
    )


def _task_filter(query: TaskQuery, owner_id: int) -> dict[str, object]:
    """
    Формирует фильтр tasks.task.list по роли владельца вебхука, статусу, проекту и сроку
    """
    filters: dict[str, object] = {ROLE_FILTERS[query.role]: owner_id}
    if query.status:
        filters["REAL_STATUS"] = list(query.status)
    if query.group_id is not None:
        filters["GROUP_ID"] = query.group_id
    if query.has_deadline:
        filters["!DEADLINE"] = ""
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


def _ensure_success(response: httpx.Response, data: BitrixResponse) -> None:
    """
    Отклоняет неуспешный HTTP-статус и ответ с ошибкой Битрикс24
    """
    if not response.is_success or "error" in data:
        raise IntegrationRejected("Битрикс24 отклонил запрос задач")
