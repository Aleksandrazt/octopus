"""
Проверки контракта Worker и операций с временным Git-репозиторием
"""

import shutil
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient

from services.common.schemas.task import Task
from services.execution_worker.config import WorkerConfig
from services.execution_worker.git_cli import GitOperationError, stop_git
from services.execution_worker.git_write import diagnose
from services.execution_worker.git_write_commands import WriteCommand
from services.execution_worker.main import create_app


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
    )
    assert response.status_code == 200
    return response.json()


def test_read_operations_use_injected_resolver(repository):
    """
    Проверяет чтение статуса и истории без Development
    """
    resolver = LocalProjects(repository)
    client = TestClient(create_app(WorkerConfig(), resolver))
    project = uuid4()
    assert submit(client, "git_status", {"project_id": "invalid"})["status"] == "failed"
    assert not resolver.requests
    args = {"project_id": str(project)}
    status = submit(client, "git_status", args)
    assert status["result"]["branch"] == "main"
    history = submit(client, "git_log", args)
    assert history["result"]["commits"][0]["subject"] == "initial"
    assert resolver.requests == [project, project]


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

    client = TestClient(create_app(WorkerConfig(), LocalProjects(repository)))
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
        stop_git(process)
        assert process.wait(timeout=3) != 0


def test_write_confirmation_and_duplicate_uuid(repository):
    """
    Проверяет разрешение записи, подтверждение и защиту от повторного исполнения
    """
    args = {"project_id": str(uuid4()), "action": "branch_create", "branch": "feature"}
    resolver = LocalProjects(repository)
    readonly = TestClient(create_app(WorkerConfig(), resolver))
    assert submit(readonly, "git_write", {**args, "confirmed": True})["status"] == "failed"
    client = TestClient(create_app(WorkerConfig(allow_write=True), resolver))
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
    client = TestClient(create_app(WorkerConfig(allow_write=True), LocalProjects(worktree)))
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
    assert (repository / ".git" / "conductor-operations" / str(task_id)).is_file()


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

    client = TestClient(create_app(WorkerConfig(), BrokenResolver()))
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
        raise RuntimeError("diagnostics fault")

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
        diagnose(operation, "merge", error)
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

    state = {"files": [{"conflict": True}]}
    monkeypatch.setattr("services.execution_worker.git_write.repository_status", lambda *_: state)
    monkeypatch.setattr("services.execution_worker.git_write.resolve_commit", expired)
    operation = WriteCommand(
        Task(id=uuid4(), type="git_write", input={}),
        repository,
        WorkerConfig(),
        repository / ".git",
        0,
    )
    result = diagnose(operation, "merge", GitOperationError("Ошибка слияния"))
    assert result == {"action": "merge", "outcome": "conflict", "state": state}
