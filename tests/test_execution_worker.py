"""
Проверки контракта Worker и операций с временным Git-репозиторием
"""

import os
import shutil
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path
from uuid import UUID, uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from services.common.schemas.task import Task
from services.execution_worker.config import WorkerConfig
from services.execution_worker.env_set_contract import EnvSetStore
from services.execution_worker.git_actions import GitAction
from services.execution_worker.git_cli import GIT_ENVIRONMENT, GitOperationError, read_git
from services.execution_worker.git_read import RepositoryFile, RepositoryState
from services.execution_worker.git_write import diagnose
from services.execution_worker.git_write_commands import WriteCommand
from services.execution_worker.lazy_secret import LazySecret
from services.execution_worker.main import create_app
from services.execution_worker.process import stop_process
from services.execution_worker.projects import ProjectResolver
from services.execution_worker.task_context import (
    RepositoryLocks,
    TaskContext,
    requires_confirmation,
    requires_confirmed_write,
)

EXECUTE_TOKEN = "task-manager-test-token"
EXECUTE_HEADERS = {"Authorization": f"Bearer {EXECUTE_TOKEN}"}


def worker_app(
    config: WorkerConfig, resolver: ProjectResolver, env_sets: EnvSetStore | None = None
) -> FastAPI:
    """
    Собирает Worker с тестовым токеном Task Manager
    """
    return create_app(config, resolver, env_sets, token=lambda: EXECUTE_TOKEN)


@dataclass
class LocalProjects:
    """
    Резолвер для испытаний без сети
    """

    repository: Path
    requests: list[UUID] = field(default_factory=list)

    def resolve(self, project_id: UUID) -> Path:
        """
        Записывает UUID запроса и выдаёт тестовый репозиторий
        """
        self.requests.append(project_id)
        return self.repository


def git(repository: Path, *args: str) -> None:
    """
    Выполняет подготовительную команду Git в тестовом репозитории
    """
    subprocess.run(
        [
            "git",
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.invalid",
            "-c",
            "commit.gpgsign=false",
            "-c",
            "core.hooksPath=/dev/null",
            *args,
        ],
        cwd=repository,
        check=True,
        capture_output=True,
        # Как у Worker: системный gitconfig хоста (core.autocrlf в Git for Windows) не влияет
        env={**os.environ, **GIT_ENVIRONMENT},
    )


@pytest.fixture
def repository(tmp_path):
    """
    Создаёт изолированный репозиторий с одним коммитом
    """
    if shutil.which("git") is None:
        pytest.skip("Требуется Git CLI")
    git(tmp_path, "init", "-b", "main", "--template=")
    git(tmp_path, "commit", "--allow-empty", "-m", "initial")
    return tmp_path


def submit(client, task_type, payload, *, task_id=None):
    """
    Отправляет команду и проверяет транспортный статус
    """
    response = client.post(
        "/execute",
        json={"id": str(task_id or uuid4()), "type": task_type, "input": payload},
        headers=EXECUTE_HEADERS,
    )
    assert response.status_code == 200
    return response.json()


def test_read_operations_use_injected_resolver(repository):
    """
    Проверяет чтение статуса и истории без Development
    """
    resolver = LocalProjects(repository)
    client = TestClient(worker_app(WorkerConfig(), resolver))
    project = uuid4()
    assert submit(client, "git_status", {"project_id": "invalid"})["status"] == "failed"
    assert not resolver.requests
    args = {"project_id": str(project)}
    status = submit(client, "git_status", args)
    assert status["result"]["branch"] == "main"
    history = submit(client, "git_log", args)
    assert history["result"]["commits"][0]["subject"] == "initial"
    assert resolver.requests == [project, project]


def test_merge_write_creates_conflict_for_inspection(repository):
    """
    Проверяет выполнение слияния через Worker и чтение возникшего конфликта
    """
    git(repository, "config", "--local", "user.name", "Workflow Test")
    git(repository, "config", "--local", "user.email", "workflow-test@example.invalid")
    file = repository / "example.txt"
    file.write_text("base\n", encoding="utf-8")
    git(repository, "add", file.name)
    git(repository, "commit", "-m", "base")
    git(repository, "switch", "-c", "topic")
    file.write_text("topic\n", encoding="utf-8")
    git(repository, "commit", "-am", "topic")
    git(repository, "switch", "main")
    file.write_text("main\n", encoding="utf-8")
    git(repository, "commit", "-am", "main")

    client = TestClient(worker_app(WorkerConfig(allow_write=True), LocalProjects(repository)))
    args = {"project_id": str(uuid4()), "confirmed": True}
    merge = submit(
        client,
        "git_write",
        args | {"action": "merge", "branch": "topic", "expected_branch": "main"},
    )
    assert merge["status"] == "succeeded", merge
    assert merge["result"]["outcome"] == "conflict"
    assert merge["result"]["merge"]["target_branch"] == "main"
    inspect = submit(client, "git_merge_state", args)
    assert inspect["result"]["conflicts"] == [file.name]
    aborted = submit(client, "git_write", args | {"action": "merge_abort"})
    assert aborted["result"]["outcome"] == "completed"
    assert file.read_text(encoding="utf-8") == "main\n"


def test_status_distinguishes_staged_untracked_and_conflicting_files(repository):
    """
    Проверяет поля записей porcelain для индекса, новых файлов и конфликтов
    """
    conflict = repository / "conflicting file.txt"
    conflict.write_text("base\n", encoding="utf-8")
    git(repository, "add", conflict.name)
    git(repository, "commit", "-m", "base")
    git(repository, "switch", "-c", "topic")
    conflict.write_text("topic\n", encoding="utf-8")
    git(repository, "commit", "-am", "topic")
    git(repository, "switch", "main")
    conflict.write_text("main\n", encoding="utf-8")
    git(repository, "commit", "-am", "main")
    with pytest.raises(subprocess.CalledProcessError):
        git(repository, "merge", "topic")
    (repository / "staged file.txt").touch()
    git(repository, "add", "staged file.txt")
    (repository / "new file.txt").touch()

    client = TestClient(worker_app(WorkerConfig(), LocalProjects(repository)))
    status = submit(client, "git_status", {"project_id": str(uuid4())})["result"]
    assert {item["path"]: (item["status"], item["conflict"]) for item in status["files"]} == {
        "conflicting file.txt": ("UU", True),
        "staged file.txt": ("A.", False),
        "new file.txt": ("??", False),
    }


def test_stop_git_terminates_process():
    """
    Проверяет остановку процесса на платформе, где выполняются тесты
    """
    with subprocess.Popen(
        [sys.executable, "-c", "import time; time.sleep(3)"],
        stdout=subprocess.PIPE,
        start_new_session=sys.platform != "win32",
    ) as process:
        stop_process(process)
        assert process.wait(timeout=3) != 0


def test_write_confirmation_and_duplicate_uuid(repository):
    """
    Проверяет разрешение записи, подтверждение и защиту от повторного исполнения
    """
    args = {"project_id": str(uuid4()), "action": "branch_create", "branch": "feature"}
    resolver = LocalProjects(repository)
    readonly = TestClient(worker_app(WorkerConfig(), resolver))
    assert submit(readonly, "git_write", {**args, "confirmed": True})["status"] == "failed"
    client = TestClient(worker_app(WorkerConfig(allow_write=True), resolver))
    assert submit(client, "git_write", args)["status"] == "failed"
    task_id = uuid4()
    assert (
        submit(client, "git_write", {**args, "confirmed": True}, task_id=task_id)["status"]
        == "succeeded"
    )
    retry = submit(
        client, "git_write", {**args, "confirmed": True, "branch": "other"}, task_id=task_id
    )
    assert retry["status"] == "failed"
    assert "UUID" in retry["error"]
    assert [
        branch["name"] for branch in submit(client, "git_branches", args)["result"]["branches"]
    ] == [
        "feature",
        "main",
    ]


def test_write_in_linked_worktree(repository, tmp_path):
    """
    Проверяет запись при .git в виде ссылки на метаданные рабочего дерева
    """
    worktree = tmp_path / "linked"
    git(repository, "worktree", "add", "-b", "linked", str(worktree))
    assert (worktree / ".git").is_file()
    client = TestClient(worker_app(WorkerConfig(allow_write=True), LocalProjects(worktree)))
    task_id = uuid4()
    state = submit(
        client,
        "git_write",
        {
            "project_id": str(uuid4()),
            "action": "branch_create",
            "branch": "child",
            "confirmed": True,
        },
        task_id=task_id,
    )
    assert state["result"]["state"]["branch"] == "linked"
    assert (repository / ".git" / "octopus-operations" / str(task_id)).is_file()


def test_unexpected_failure_is_terminal(tmp_path, caplog):
    """
    Возвращает неуспешную задачу и записывает причину внутреннего сбоя в журнал
    """

    class BrokenResolver:
        """
        Источник путей с неожиданной ошибкой
        """

        def resolve(self, project_id: UUID) -> Path:
            """
            Имитирует ошибку адаптера
            """
            raise RuntimeError("resolver fault")

    client = TestClient(worker_app(WorkerConfig(), BrokenResolver()))
    task_id = uuid4()
    outcome = submit(client, "git_status", {"project_id": str(uuid4())}, task_id=task_id)
    assert outcome["status"] == "failed"
    assert str(task_id) in outcome["error"]
    assert "resolver fault" in caplog.text


def test_failure_while_reading_diagnostics_preserves_git_error(repository, monkeypatch):
    """
    Сохраняет первичную ошибку, если дополнительный Git-статус тоже недоступен
    """

    def unreadable(*args):
        """
        Имитирует сбой получения дополнительного состояния
        """
        raise OSError("diagnostics fault")

    monkeypatch.setattr("services.execution_worker.git_write.repository_status", unreadable)
    operation = WriteCommand(
        task=Task(id=uuid4(), type="git_write", input={}),
        repository=repository,
        config=WorkerConfig(),
        git_dir=repository / ".git",
        deadline=0,
    )
    error = GitOperationError("primary Git error")
    with pytest.raises(GitOperationError) as result:
        diagnose(operation, GitAction.MERGE, error)
    assert result.value is error


def test_missing_merge_commit_keeps_conflict_outcome(repository, monkeypatch):
    """
    Сохраняет структурированный конфликт, если срок чтения MERGE_HEAD истёк
    """

    def expired(*args):
        """
        Имитирует истечение общего срока операций Git
        """
        raise GitOperationError("Истекло время ожидания Git")

    state = RepositoryState(
        "main", None, None, 0, 0, True, [RepositoryFile("UU", "a", True)], False
    )
    monkeypatch.setattr("services.execution_worker.git_write.repository_status", lambda *_: state)
    monkeypatch.setattr("services.execution_worker.git_write.resolve_commit", expired)
    operation = WriteCommand(
        Task(id=uuid4(), type="git_write", input={}),
        repository,
        WorkerConfig(),
        repository / ".git",
        0,
    )
    result = diagnose(operation, GitAction.MERGE, GitOperationError("Ошибка слияния"))
    assert result == {"action": "merge", "outcome": "conflict", "state": state.payload()}


def guarded_context(config: WorkerConfig, payload: dict) -> TaskContext:
    """
    Создаёт контекст задачи без репозитория
    """
    return TaskContext(
        Task(id=uuid4(), type="git_write", input=payload),
        config,
        LocalProjects(Path()),
        RepositoryLocks(),
    )


@pytest.mark.parametrize(
    ("config", "payload", "refusal"),
    [
        (WorkerConfig(), {"confirmed": True}, "GIT_ALLOW_WRITE=1"),
        (WorkerConfig(allow_write=True), {}, "Нужно подтверждение записи"),
        (WorkerConfig(allow_write=True), {"confirmed": "true"}, "Нужно подтверждение"),
        (WorkerConfig(allow_write=True), {"confirmed": True}, None),
    ],
)
def test_requires_confirmed_write(config, payload, refusal):
    """
    Пропускает обработчик при разрешении записи и подтверждении, иначе объясняет
    """
    calls = []

    @requires_confirmed_write("Нужно подтверждение записи")
    def handler(ctx):
        """
        Записывает факт вызова
        """
        calls.append(ctx)
        return {"done": True}

    ctx = guarded_context(config, payload)
    if refusal is None:
        assert handler(ctx) == {"done": True}
        assert calls == [ctx]
        return
    with pytest.raises(GitOperationError, match=refusal):
        handler(ctx)
    assert not calls


def test_requires_confirmation_ignores_write_permission():
    """
    Требует только подтверждения пользователя и сохраняет метаданные обработчика
    """

    @requires_confirmation("Подтверди передачу")
    def handler(ctx):
        """
        Возвращает пустой результат
        """
        return {}

    assert handler.__name__ == "handler"
    assert handler(guarded_context(WorkerConfig(), {"confirmed": True})) == {}
    with pytest.raises(GitOperationError, match="Подтверди передачу"):
        handler(guarded_context(WorkerConfig(allow_write=True), {}))


@pytest.mark.parametrize(
    "task_type",
    ["claude_develop", "git_commit_message", "git_apply_conflict", "git_cleanup_worktree"],
)
def test_removed_ai_task_types_are_unknown(tmp_path, task_type):
    """
    Отклоняет команды убранной интеграции с Claude Code без обращения к Development
    """
    resolver = LocalProjects(tmp_path)
    client = TestClient(worker_app(WorkerConfig(allow_write=True), resolver))
    outcome = submit(client, task_type, {"project_id": str(uuid4()), "confirmed": True})
    assert outcome == {"status": "failed", "error": "Неизвестный тип задачи"}
    assert not resolver.requests


@pytest.mark.parametrize(
    ("token", "headers", "status"),
    [
        ("", EXECUTE_HEADERS, 503),
        (EXECUTE_TOKEN, {}, 401),
        (EXECUTE_TOKEN, {"Authorization": "Bearer wrong"}, 401),
        (EXECUTE_TOKEN, {"Authorization": EXECUTE_TOKEN}, 401),
        (EXECUTE_TOKEN, EXECUTE_HEADERS, 200),
    ],
)
def test_execute_requires_task_manager_token(tmp_path, token, headers, status):
    """
    Исполняет задачу только с верным токеном, а без настроенного токена закрыт
    """
    client = TestClient(create_app(WorkerConfig(), LocalProjects(tmp_path), token=lambda: token))
    task = {"id": str(uuid4()), "type": "echo", "input": {"x": 1}}

    response = client.post("/execute", json=task, headers=headers)

    assert response.status_code == status
    assert client.get("/health").status_code == 200


def test_lazy_secret_rereads_until_token_appears(tmp_path):
    """
    Пустой токен не запоминается: выпущенный позже файл подхватится без перезапуска
    """
    token_file = tmp_path / "worker_token"
    token = LazySecret("WORKER_TOKEN", {"WORKER_TOKEN_FILE": str(token_file)})

    assert token() == ""
    token_file.write_text(f"{EXECUTE_TOKEN}\n", encoding="utf-8")
    assert token() == EXECUTE_TOKEN
    token_file.unlink()
    assert token() == EXECUTE_TOKEN


def test_git_runs_with_hardened_config_and_environment(tmp_path, monkeypatch):
    """
    Git запускается без помощников учётных данных, askpass и системного gitconfig
    """
    calls = []

    def capture(command, **kwargs):
        """
        Запоминает команду и окружение вместо запуска Git
        """
        calls.append((command, kwargs["env"]))
        return b"", False, 0

    monkeypatch.setattr("services.execution_worker.git_cli.capture_stdout", capture)
    read_git(tmp_path, ["status"], deadline=0, environment={"GIT_CONFIG_NOSYSTEM": "0"})

    [(command, env)] = calls
    settings = {command[index + 1] for index, part in enumerate(command) if part == "-c"}
    assert {"credential.helper=", "core.askPass=", "protocol.ext.allow=never"} <= settings
    assert f"safe.directory={tmp_path}" in settings
    assert command[-1] == "status"
    assert env["GIT_CONFIG_NOSYSTEM"] == "1" and env["GIT_TERMINAL_PROMPT"] == "0"
