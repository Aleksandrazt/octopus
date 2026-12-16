"""
Проверки контракта Worker и операций с временным Git-репозиторием
"""

import json
import shutil
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path
from time import monotonic
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient

from services.common.schemas.task import Task
from services.execution_worker import development_tasks
from services.execution_worker.claude import ClaudeClient
from services.execution_worker.config import WorkerConfig
from services.execution_worker.development_worktree import create_worktree
from services.execution_worker.git_actions import GitAction
from services.execution_worker.git_cli import GitOperationError
from services.execution_worker.git_read import RepositoryFile, RepositoryState
from services.execution_worker.git_write import diagnose
from services.execution_worker.git_write_commands import WriteCommand
from services.execution_worker.main import create_app
from services.execution_worker.process import stop_process
from services.execution_worker.task_context import (
    RepositoryLocks,
    TaskContext,
    requires_confirmation,
    requires_confirmed_write,
)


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

    client = TestClient(create_app(WorkerConfig(allow_write=True), LocalProjects(repository)))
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


def test_commit_message_uses_only_staged_diff(repository, monkeypatch):
    """
    Проверяет передачу результата git_diff в Claude Code без доступа к репозиторию
    """
    file = repository / "example.txt"
    file.write_text("staged content\n", encoding="utf-8")
    git(repository, "add", file.name)
    file.write_text("unstaged content\n", encoding="utf-8")
    (repository / "untracked.txt").touch()
    project = uuid4()
    resolver = LocalProjects(repository)
    client = TestClient(create_app(WorkerConfig(claude_timeout=60), resolver))
    diff = submit(client, "git_diff", {"project_id": str(project)})["result"]

    def run_claude(command, **options):
        """
        Проверяет вход CLI и имитирует ответ на русском
        """
        assert command[0] == "claude"
        assert command[command.index("--tools") + 1] == ""
        assert options["cwd"] != repository
        assert "BITRIX_WEBHOOK_URL" not in options["env"]
        assert "TELEGRAM_BOT_TOKEN" not in options["env"]
        assert options["env"]["ANTHROPIC_API_KEY"] == "claude-only"
        assert 58 < options["deadline"] - monotonic() <= 60
        assert b"+staged content" in options["input_data"]
        assert options["input_data"] == diff["staged"].encode()
        return "Добавь пример\n".encode(), False, 0

    monkeypatch.setenv("BITRIX_WEBHOOK_URL", "private")
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", "private")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "claude-only")
    client = TestClient(
        create_app(WorkerConfig(claude_timeout=60), resolver, claude=ClaudeClient(run_claude))
    )
    assert submit(client, "git_commit_message", diff) == {
        "status": "succeeded",
        "result": {"message": "Добавь пример"},
    }
    assert resolver.requests == [project]


def test_development_writes_to_its_worktree(repository):
    """
    Проверяет изоляцию изменений, обработку замечания и подготовку черновиков
    """
    run_id = uuid4()
    project = str(uuid4())
    source = repository / "local.txt"
    source.write_text("пользовательские правки", encoding="utf-8")
    edits = []
    contexts = []
    comment = {"author": "Иван", "created_at": None, "text": "Нужен экспорт"}

    def edit(instruction, context, timeout, worktree):
        """
        Имитирует реализацию и исправление замечания только в worktree
        """
        edits.append(worktree)
        contexts.append(json.loads(context))
        (worktree / "new.txt").write_text(f"revision {len(edits)}\n", encoding="utf-8")
        return "Готово"

    def generate(instruction, diff, timeout):
        """
        Запрашивает исправление первой версии и принимает вторую
        """
        assert b"local.txt" not in diff
        if instruction == development_tasks.REVIEW_INSTRUCTION:
            return "OK" if b"+revision 2" in diff else "Исправь первую версию"
        assert b"+revision 2" in diff
        return "Описание результата"

    client = TestClient(
        create_app(
            WorkerConfig(allow_write=True, claude_timeout=60),
            LocalProjects(repository),
            claude=SimpleNamespace(edit=edit, generate=generate),
        )
    )
    implementation = submit(
        client,
        "claude_develop",
        {
            "run_id": str(run_id),
            "project_id": project,
            "base_ref": "refs/heads/main",
            "title": "Пример",
            "comments": [comment],
            "confirmed": True,
        },
    )
    assert implementation["status"] == "succeeded", implementation
    assert contexts[0]["comments"] == [comment]
    review = submit(client, "claude_review_checks", implementation["result"])
    assert review["status"] == "succeeded", review
    assert review["result"]["attempts"] == 2
    assert edits == [repository / ".git" / "conductor-runs" / str(run_id)] * 2
    assert not (repository / "new.txt").exists()
    assert source.read_text(encoding="utf-8") == "пользовательские правки"
    drafts = submit(client, "claude_development_drafts", review["result"])
    assert drafts["status"] == "succeeded", drafts
    assert drafts["result"]["description"] == "Описание результата"


def test_worktree_cleanup_preserves_changes_and_unmerged_commits(repository):
    """
    Удаляет worktree запуска только после ручного коммита и слияния
    """
    run_id = uuid4()
    tree, _ = create_worktree(repository, run_id, "refs/heads/main")
    branch = f"conductor/run-{run_id}"
    client = TestClient(create_app(WorkerConfig(allow_write=True), LocalProjects(repository)))
    args = {"project_id": str(uuid4()), "run_id": str(run_id), "confirmed": True}
    (tree / "keep.txt").write_text("important\n", encoding="utf-8")
    assert submit(client, "git_cleanup_worktree", args)["status"] == "failed"
    git(tree, "add", "keep.txt")
    git(tree, "commit", "-m", "keep")
    assert submit(client, "git_cleanup_worktree", args)["status"] == "failed"
    git(repository, "merge", "--ff-only", branch)
    assert submit(client, "git_cleanup_worktree", args)["result"]["removed"] is True
    assert not tree.exists()
    assert (repository / "keep.txt").is_file()
    assert submit(client, "git_cleanup_worktree", args)["result"]["removed"] is True


def test_apply_git_conflict_proposal_requires_current_fingerprint(repository):
    """
    Проверяет просмотр и подтверждение исправления реального конфликта Git
    """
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
    with pytest.raises(subprocess.CalledProcessError):
        git(repository, "merge", "topic")

    resolved = "строка результата " * 750 + "\n"

    def propose(command, **options):
        """
        Имитирует ответ CLI с полным текстом файла размером более 4 КиБ
        """
        assert b"<<<<<<<" in options["input_data"]
        return json.dumps({"content": resolved}).encode(), False, 0

    config = WorkerConfig(allow_write=True, claude_timeout=60)
    client = TestClient(create_app(config, LocalProjects(repository), claude=ClaudeClient(propose)))
    args = {"project_id": str(uuid4()), "path": file.name, "confirmed": True}
    proposal = submit(client, "claude_git_conflict_proposal", args)
    assert proposal["status"] == "succeeded", proposal
    payload = args | proposal["result"]
    stale = submit(client, "git_apply_conflict", payload | {"expected_fingerprint": "invalid"})
    assert stale["status"] == "failed"
    assert "<<<<<<<" in file.read_text(encoding="utf-8")
    applied = submit(client, "git_apply_conflict", payload)
    assert applied["status"] == "succeeded", applied
    assert not any(entry["conflict"] for entry in applied["result"]["state"]["files"])
    assert file.read_text(encoding="utf-8") == resolved


@pytest.mark.parametrize(
    ("timeout", "payload", "error"),
    [
        (0, {}, "выключена"),
        (60, {"staged": ""}, "нет изменений"),
        (60, {"staged": "diff", "truncated": {"staged": True}}, "полный diff"),
        (60, {"staged": "x" * 65537, "truncated": {"staged": False}}, "64 КиБ"),
    ],
)
def test_commit_message_rejects_unusable_diff(tmp_path, timeout, payload, error):
    """
    Проверяет отказ до вызова Claude Code при недоступном или неполном diff
    """

    def unexpected_call(*args, **kwargs):
        """
        Отклоняет любой запуск CLI для непригодных входных данных
        """
        pytest.fail("Claude Code не должен запускаться")

    client = TestClient(
        create_app(
            WorkerConfig(claude_timeout=timeout),
            LocalProjects(tmp_path),
            claude=ClaudeClient(unexpected_call),
        )
    )
    outcome = submit(client, "git_commit_message", payload)
    assert outcome["status"] == "failed"
    assert error in outcome["error"]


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
        stop_process(process)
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
    Создаёт контекст задачи без репозитория и Claude Code
    """
    return TaskContext(
        Task(id=uuid4(), type="git_write", input=payload),
        config,
        LocalProjects(Path()),
        RepositoryLocks(),
        SimpleNamespace(),
    )


@pytest.mark.parametrize(
    ("config", "payload", "claude", "allowed"),
    [
        (WorkerConfig(), {"confirmed": True}, False, False),
        (WorkerConfig(allow_write=True), {}, False, False),
        (WorkerConfig(allow_write=True), {"confirmed": "true"}, False, False),
        (WorkerConfig(allow_write=True), {"confirmed": True}, False, True),
        (WorkerConfig(allow_write=True), {"confirmed": True}, True, False),
        (WorkerConfig(allow_write=True, claude_timeout=60), {"confirmed": True}, True, True),
    ],
)
def test_requires_confirmed_write(config, payload, claude, allowed):
    """
    Пропускает обработчик только при разрешении записи, подтверждении и включённом Claude Code
    """
    calls = []

    @requires_confirmed_write("Нужно подтверждение записи", claude=claude)
    def handler(ctx):
        """
        Записывает факт вызова
        """
        calls.append(ctx)
        return {"done": True}

    ctx = guarded_context(config, payload)
    if allowed:
        assert handler(ctx) == {"done": True}
        assert calls == [ctx]
        return
    with pytest.raises(GitOperationError, match="Нужно подтверждение записи"):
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


def test_unconfirmed_cleanup_skips_project_lookup(tmp_path):
    """
    Отклоняет неподтверждённую уборку worktree до обращения к Development
    """
    resolver = LocalProjects(tmp_path)
    client = TestClient(create_app(WorkerConfig(allow_write=True), resolver))
    outcome = submit(
        client, "git_cleanup_worktree", {"project_id": str(uuid4()), "run_id": str(uuid4())}
    )
    assert outcome == {
        "status": "failed",
        "error": "Для уборки worktree нужны разрешение записи и подтверждение",
    }
    assert not resolver.requests


@pytest.mark.parametrize("run_id", [None, 42, "not-a-uuid"])
def test_cleanup_rejects_invalid_run_id(tmp_path, run_id):
    """
    Сообщает о некорректном UUID запуска
    """
    client = TestClient(create_app(WorkerConfig(allow_write=True), LocalProjects(tmp_path)))
    payload = {"project_id": str(uuid4()), "confirmed": True, "run_id": run_id}
    outcome = submit(client, "git_cleanup_worktree", payload)
    assert outcome == {"status": "failed", "error": "Ожидается UUID запуска в run_id"}
