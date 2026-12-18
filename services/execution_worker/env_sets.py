"""
Снимок .env проекта в набор Credentials и запись набора обратно в проект

Значения переменных идут только напрямую между Worker и Credentials: в аргументах и
результатах задач, а значит в очереди и в Workflow, есть лишь идентификатор набора и
имена переменных.
"""

import json
import os
from collections.abc import Callable, Mapping
from contextlib import AbstractContextManager
from dataclasses import dataclass, field
from http import HTTPStatus
from pathlib import Path, PurePosixPath
from typing import IO, Final
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from uuid import UUID

from pydantic import JsonValue

from services.common.config import secret_setting
from services.common.timeouts import development_lookup_timeout
from services.execution_worker.env_files import parse_env
from services.execution_worker.env_set_contract import EnvSetStore, StoredEnvSet
from services.execution_worker.git_cli import GitOperationError
from services.execution_worker.git_input import required_uuid
from services.execution_worker.project_env import (
    ENV_NAME,
    EnvFileError,
    read_project_file,
    writable_env,
    write_atomically,
)
from services.execution_worker.task_context import (
    TaskContext,
    requires_confirmation,
    requires_confirmed_write,
)

URL_VARIABLE: Final = "CREDENTIALS_URL"
DEFAULT_URL: Final = "http://credentials:8000"
TOKEN_VARIABLE: Final = "CREDENTIALS_TOKEN"
# Файл кладёт secrets-init в том secrets-execution-worker
DEFAULT_TOKEN_FILE: Final = "/run/octopus/secrets/execution-worker_credentials_token"
INTERNAL_PATH: Final = "/internal/env-sets"
TARGET_MAX: Final = 256
NAME_MAX: Final = 200
# Сравнение без учёта регистра: каталоги с хоста Windows его не различают
FORBIDDEN_PARTS: Final = frozenset({"..", ".git"})
JSON_TYPE: Final = "application/json"
NOT_CONNECTED: Final = "Worker не подключён к Credentials: нет адреса или токена"


class EnvSetError(GitOperationError):
    """
    Набор env нельзя получить, сохранить или записать в проект
    """


type OpenUrl = Callable[..., AbstractContextManager[IO[bytes]]]


@dataclass(slots=True)
class WorkerToken:
    """
    Токен Worker из окружения или файла secrets-init

    Запоминается только непустой токен: если secrets-init ещё не выпустил файл,
    следующая задача прочитает его снова без перезапуска Worker.
    """

    env: Mapping[str, str]
    _value: str = field(default="", repr=False)

    def __call__(self) -> str:
        """
        Текущее значение токена или пустая строка, если его ещё нет
        """
        if not self._value:
            try:
                self._value = secret_setting(TOKEN_VARIABLE, self.env)
            except OSError:
                self._value = ""
        return self._value


@dataclass(frozen=True, slots=True)
class CredentialsEnvSets:
    """
    Клиент внутренних маршрутов наборов env с токеном Worker
    """

    base_url: str
    token: Callable[[], str] = field(repr=False)
    timeout: float
    open_url: OpenUrl = urlopen

    @classmethod
    def from_env(cls) -> "CredentialsEnvSets":
        """
        Прочитать адрес Credentials, токен Worker и бюджет запроса из окружения
        """
        env = dict(os.environ)
        env.setdefault(f"{TOKEN_VARIABLE}_FILE", DEFAULT_TOKEN_FILE)
        return cls(
            os.getenv(URL_VARIABLE, DEFAULT_URL).strip().rstrip("/"),
            WorkerToken(env),
            development_lookup_timeout(),
        )

    def read(self, env_set_id: UUID, project_id: UUID) -> StoredEnvSet:
        """
        Получить набор проекта вместе с содержимым; Credentials сверяет проект сам
        """
        query = urlencode({"project_id": str(project_id)})
        return self._send("GET", f"{INTERNAL_PATH}/{env_set_id}?{query}")

    def describe(self, env_set_id: UUID, project_id: UUID) -> StoredEnvSet:
        """
        Получить метаданные набора проекта без расшифровки содержимого
        """
        query = urlencode({"project_id": str(project_id), "include_content": "false"})
        return self._send("GET", f"{INTERNAL_PATH}/{env_set_id}?{query}")

    def create(self, name: str, project_id: UUID, target: str, content: str) -> StoredEnvSet:
        """
        Сохранить новый набор проекта
        """
        body = {"name": name, "project_id": str(project_id), "target": target, "content": content}
        return self._send("POST", INTERNAL_PATH, body)

    def replace(
        self, env_set_id: UUID, project_id: UUID, target: str, content: str
    ) -> StoredEnvSet:
        """
        Заменить содержимое и путь файла существующего набора проекта
        """
        body = {"project_id": str(project_id), "target": target, "content": content}
        return self._send("PUT", f"{INTERNAL_PATH}/{env_set_id}", body)

    def _send(self, method: str, path: str, body: dict[str, str] | None = None) -> StoredEnvSet:
        """
        Выполнить запрос и разобрать набор из ответа; текст ошибок без значений
        """
        token = self.token()
        if not self.base_url or not token:
            raise EnvSetError(NOT_CONNECTED)
        request = Request(
            f"{self.base_url}{path}",
            data=None if body is None else json.dumps(body).encode("utf-8"),
            method=method,
            headers={"Authorization": f"Bearer {token}", "Content-Type": JSON_TYPE},
        )
        try:
            with self.open_url(request, timeout=self.timeout) as response:
                payload = json.load(response)
        except HTTPError as exc:
            raise EnvSetError(http_error_message(exc.code)) from exc
        except (OSError, ValueError) as exc:
            raise EnvSetError("Credentials недоступен") from exc
        return stored_env_set(payload)


HTTP_ERRORS: Final = {
    HTTPStatus.NOT_FOUND: "Набор env не найден в проекте",
    HTTPStatus.CONFLICT: "Набор env с таким названием в проекте уже есть",
    HTTPStatus.UNPROCESSABLE_ENTITY: "Credentials отклонил набор: проверь название, путь и размер",
    HTTPStatus.UNAUTHORIZED: "Credentials не принял токен Worker",
    HTTPStatus.FORBIDDEN: "Credentials не разрешил Worker доступ к наборам env",
}


def http_error_message(status: int) -> str:
    """
    Понятное сообщение об ответе Credentials с ошибкой
    """
    return HTTP_ERRORS.get(status, "Credentials вернул ошибку")


def stored_env_set(payload: object) -> StoredEnvSet:
    """
    Разобрать ответ Credentials с набором
    """
    if not isinstance(payload, dict):
        raise EnvSetError("Credentials вернул неожиданный ответ")
    try:
        return StoredEnvSet(
            id_=str(payload["id"]),
            name=str(payload["name"]),
            project_id=UUID(str(payload["project_id"])),
            target=str(payload["target"]),
            keys=[str(key) for key in payload["keys"]],
            content=payload.get("content"),
        )
    except (KeyError, TypeError, ValueError) as exc:
        raise EnvSetError("Credentials вернул неожиданный ответ") from exc


def env_set_store(ctx: TaskContext) -> EnvSetStore:
    """
    Хранилище наборов, переданное Worker при сборке приложения
    """
    if ctx.env_sets is None:
        raise EnvSetError(NOT_CONNECTED)
    return ctx.env_sets


def requested_target(value: JsonValue, default: str = ENV_NAME) -> PurePosixPath:
    """
    Относительный путь файла внутри репозитория без выхода через .. и без .git
    """
    if value is None:
        value = default
    if not isinstance(value, str) or not value.strip() or len(value) > TARGET_MAX:
        raise EnvSetError("Укажи в target путь файла внутри репозитория, например .env")
    path = PurePosixPath(value.strip())
    if not path.parts or path.parts == (".",):
        raise EnvSetError("Укажи в target путь файла внутри репозитория, например .env")
    if "\\" in value or path.is_absolute() or ":" in path.parts[0]:
        raise EnvSetError("Путь target должен быть относительным и записанным через /")
    parts = {part.casefold() for part in path.parts}
    if value.endswith("/") or FORBIDDEN_PARTS.intersection(parts):
        raise EnvSetError("Путь target не должен указывать на каталог, .git или выходить через ..")
    return path


def requested_name(value: JsonValue) -> str:
    """
    Название нового набора от 1 до 200 символов
    """
    if not isinstance(value, str) or not value.strip() or len(value.strip()) > NAME_MAX:
        raise EnvSetError("Укажи env_set_id набора или name нового набора до 200 символов")
    return value.strip()


def optional_env_set_id(ctx: TaskContext) -> UUID | None:
    """
    Идентификатор существующего набора, если он передан
    """
    if ctx.task.input.get("env_set_id") is None:
        return None
    return required_uuid(ctx.task, "env_set_id", "Ожидается UUID набора в env_set_id")


def readable_env(repository: Path, target: PurePosixPath) -> str:
    """
    Прочитать файл env проекта: ссылка и файл больше лимита отклоняются
    """
    path = writable_env(repository, target)
    if not path.is_file():
        raise EnvFileError(f"Файла {target} в репозитории нет")
    return read_project_file(repository, target, strict=True)


def env_keys(text: str) -> list[str]:
    """
    Имена переменных файла в порядке первого появления
    """
    return list(parse_env(text))


@requires_confirmation("Для сохранения .env в Credentials нужно подтверждение")
def project_env_capture(ctx: TaskContext) -> dict[str, JsonValue]:
    """
    Сохранить файл env проекта в новый или существующий набор Credentials
    """
    project_id = required_uuid(ctx.task, "project_id", "Ожидается UUID проекта в project_id")
    env_set_id = optional_env_set_id(ctx)
    store = env_set_store(ctx)
    name = None if env_set_id else requested_name(ctx.task.input.get("name"))
    default_target = store.describe(env_set_id, project_id).target if env_set_id else ENV_NAME
    target = requested_target(ctx.task.input.get("target"), default_target)
    content = readable_env(ctx.repository(), target)
    stored = (
        store.replace(env_set_id, project_id, str(target), content)
        if env_set_id
        else store.create(str(name), project_id, str(target), content)
    )
    return {
        "env_set_id": stored.id_,
        "name": stored.name,
        "target": stored.target,
        "keys": list(stored.keys),
    }


@requires_confirmed_write("Для записи .env из набора нужны разрешение записи и подтверждение")
def project_env_apply(ctx: TaskContext) -> dict[str, JsonValue]:
    """
    Записать содержимое набора Credentials в файл env проекта целиком
    """
    project_id = required_uuid(ctx.task, "project_id", "Ожидается UUID проекта в project_id")
    env_set_id = required_uuid(ctx.task, "env_set_id", "Ожидается UUID набора в env_set_id")
    stored = env_set_store(ctx).read(env_set_id, project_id)
    if stored.project_id != project_id or stored.content is None:
        raise EnvSetError("Набор env не найден в проекте")
    target = requested_target(ctx.task.input.get("target"), stored.target)
    repository = ctx.repository()
    with ctx.writing():
        path = writable_env(repository, target)
        if not path.parent.is_dir():
            raise EnvFileError(f"Каталога для {target} в репозитории нет")
        previous = read_project_file(repository, target) if path.is_file() else ""
        write_atomically(path, stored.content)
    return {
        "target": str(target),
        # Имена переменных считает Credentials: так capture и apply их не расходятся
        "keys": list(stored.keys),
        "written": True,
        "previous_keys": env_keys(previous),
    }
