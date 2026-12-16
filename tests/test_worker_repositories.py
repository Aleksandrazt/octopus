"""
Проверки общей папки с кодом, блокировок записи по репозиториям и отправки ветки
"""

import io
import json
import shutil
from contextlib import contextmanager
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from services.common.schemas.task import Task
from services.execution_worker.config import WorkerConfig
from services.execution_worker.git_cli import GitOperationError
from services.execution_worker.main import create_app
from services.execution_worker.projects import DevelopmentProjectResolver, container_path
from services.execution_worker.task_context import RepositoryLocks, TaskContext
from tests.test_execution_worker import LocalProjects, git, submit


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


def development_returning(local_path: str):
    """
    Подменяет запрос к Development ответом с указанным путём проекта
    """

    @contextmanager
    def open_url(url, timeout):
        """
        Отдаёт карточку проекта
        """
        yield io.BytesIO(json.dumps({"local_path": local_path}).encode())

    return open_url


@pytest.mark.parametrize(
    ("local_path", "host_root", "relative"),
    [
        (r"F:\Code\conductor", r"F:\Code", "conductor"),
        ("f:/code/Shop/api", "F:\\Code\\", "Shop/api"),
        ("/home/me/code/app", "/home/me/code", "app"),
    ],
)
def test_container_path_maps_host_folder(tmp_path, local_path, host_root, relative):
    """
    Переводит путь хоста в путь общей папки; диск Windows сравнивается без учёта регистра
    """
    assert container_path(local_path, host_root, tmp_path) == tmp_path.joinpath(relative)


@pytest.mark.parametrize(
    ("local_path", "host_root"),
    [
        (r"F:\Other\app", r"F:\Code"),
        (r"F:\Code", r"F:\Code"),
        (r"F:\Code\..\secret", r"F:\Code"),
        (r"F:\Code\app\..\..\secret", r"F:\Code"),
        ("/home/me/Code/app", "/home/me/code"),
        ("/home/me/code-old/app", "/home/me/code"),
        (r"F:\Code\app", "/home/me/code"),
    ],
)
def test_container_path_rejects_outside_root(tmp_path, local_path, host_root):
    """
    Отклоняет пути вне общей папки, саму папку и выход через ..
    """
    with pytest.raises(GitOperationError, match="вне папок с кодом"):
        container_path(local_path, host_root, tmp_path)


def test_container_path_rejects_symlink_escape(tmp_path):
    """
    Отклоняет ссылку внутри общей папки, ведущую наружу
    """
    mount, outside = tmp_path / "code", tmp_path / "outside"
    mount.mkdir()
    outside.mkdir()
    try:
        (mount / "link").symlink_to(outside, target_is_directory=True)
    except OSError:
        pytest.skip("Символические ссылки недоступны")
    with pytest.raises(GitOperationError):
        container_path(r"F:\Code\link", r"F:\Code", mount)


def test_resolver_uses_code_root_and_keeps_single_mode(tmp_path):
    """
    С общей папкой путь берётся из неё, без неё работает одиночное подключение
    """
    shared = WorkerConfig(code_root_host=r"F:\Code", code_root=tmp_path)
    resolver = DevelopmentProjectResolver(shared, development_returning(r"F:\Code\shop"))
    assert resolver.resolve(uuid4()) == tmp_path / "shop"
    single = WorkerConfig(project_path=r"F:\Code\shop")
    assert DevelopmentProjectResolver(single, development_returning(r"F:\Code\shop")).resolve(
        uuid4()
    ) == Path("/git-project")
    with pytest.raises(GitOperationError, match="не соответствует"):
        DevelopmentProjectResolver(single, development_returning(r"F:\Code\other")).resolve(uuid4())
    with pytest.raises(GitOperationError, match="не подключён"):
        DevelopmentProjectResolver(WorkerConfig(), development_returning("x")).resolve(uuid4())


def test_resolver_finds_project_in_any_code_root(tmp_path):
    """
    Проекты из разных папок с кодом находятся каждый в своём слоте монтирования
    """
    config = WorkerConfig(code_roots_host=(r"F:\job", "", "F:\\Code\\"), code_root=tmp_path)
    assert [root.mount for root in config.code_roots] == [tmp_path / "1", tmp_path / "3"]
    job = DevelopmentProjectResolver(config, development_returning(r"f:\JOB\crm"))
    assert job.resolve(uuid4()) == tmp_path / "1" / "crm"
    code = DevelopmentProjectResolver(config, development_returning(r"F:\Code\site"))
    assert code.resolve(uuid4()) == tmp_path / "3" / "site"
    with pytest.raises(GitOperationError, match="вне папок с кодом"):
        DevelopmentProjectResolver(config, development_returning(r"D:\work\x")).resolve(uuid4())


def test_config_reads_code_root(monkeypatch):
    """
    Читает общую папку из окружения и подставляет точку монтирования по умолчанию
    """
    monkeypatch.setenv("GIT_CODE_ROOT_HOST", r"F:\Code")
    monkeypatch.delenv("GIT_CODE_ROOT", raising=False)
    config = WorkerConfig.from_env()
    assert (config.code_root_host, config.code_root) == (r"F:\Code", Path("/code"))
    monkeypatch.setenv("GIT_CODE_ROOT", "/mnt/code")
    monkeypatch.setenv("GIT_CODE_ROOT_HOST", "")
    config = WorkerConfig.from_env()
    assert (config.code_root_host, config.code_root) == (None, Path("/mnt/code"))
    monkeypatch.setenv("GIT_CODE_ROOTS", r"F:\job;F:\Code;")
    roots = WorkerConfig.from_env().code_roots
    assert [(root.host, root.mount) for root in roots] == [
        (r"F:\job", Path("/mnt/code/1")),
        (r"F:\Code", Path("/mnt/code/2")),
    ]


def locked_context(locks: RepositoryLocks, path: Path) -> TaskContext:
    """
    Создаёт контекст задачи записи для указанного репозитория
    """
    (path / ".git").mkdir(parents=True, exist_ok=True)
    task = Task(id=uuid4(), type="git_write", input={"project_id": str(uuid4())})
    return TaskContext(task, WorkerConfig(), LocalProjects(path), locks)


def test_write_lock_is_per_repository(tmp_path):
    """
    Запись в один репозиторий не мешает другому, повторная запись в тот же отклоняется
    """
    locks = RepositoryLocks()
    first, second = tmp_path / "first", tmp_path / "second"
    with locked_context(locks, first).writing():
        with locked_context(locks, second).writing():
            pass
        with pytest.raises(GitOperationError, match="уже выполняется"):
            with locked_context(locks, first).writing():
                pass
    with locked_context(locks, first).writing():
        pass


@pytest.fixture
def pushed(repository, tmp_path_factory):
    """
    Подключает к репозиторию пустой bare-remote origin и создаёт рабочую ветку
    """
    remote = tmp_path_factory.mktemp("remote")
    git(remote, "init", "--bare", "-b", "main", "--template=")
    git(repository, "remote", "add", "origin", str(remote))
    git(repository, "switch", "-c", "feature")
    git(repository, "commit", "--allow-empty", "-m", "feature")
    client = TestClient(create_app(WorkerConfig(allow_write=True), LocalProjects(repository)))
    return client, repository, remote


def push(client, **payload):
    """
    Отправляет подтверждённую команду push
    """
    return submit(
        client,
        "git_write",
        {"project_id": str(uuid4()), "confirmed": True, "action": "push"} | payload,
    )


def test_push_sets_upstream_and_reports_state(pushed):
    """
    Первая отправка создаёт upstream, вторая проходит без изменений
    """
    client, repository, remote = pushed
    first = push(client, branch="feature")
    assert first["status"] == "succeeded", first
    result = first["result"]
    assert (result["action"], result["outcome"]) == ("push", "completed")
    assert result["state"]["branch"] == "feature"
    assert result["state"]["upstream"] == "origin/feature"
    assert (result["state"]["ahead"], result["state"]["behind"]) == (0, 0)
    assert result["push"]["remote"] == "origin"
    assert result["push"]["upstream"] == "origin/feature"
    assert "refs/heads/feature" in result["push"]["output"]
    status = submit(client, "git_status", {"project_id": str(uuid4())})["result"]
    assert status["upstream"] == "origin/feature"
    git(repository, "commit", "--allow-empty", "-m", "next")
    assert submit(client, "git_status", {"project_id": str(uuid4())})["result"]["ahead"] == 1
    again = push(client, branch="feature")
    assert again["status"] == "succeeded", again
    assert again["result"]["state"]["ahead"] == 0


@pytest.mark.parametrize(
    ("payload", "error"),
    [
        ({"branch": "main"}, "отличается"),
        ({}, "Укажи branch"),
        ({"branch": "feature", "remote": "--receive-pack=evil"}, "remote"),
        ({"branch": "feature", "remote": "upstream"}, "не настроен"),
        ({"branch": "feature", "set_upstream": "yes"}, "set_upstream"),
        ({"branch": "feature", "force": True}, "Принудительн"),
    ],
)
def test_push_rejects_unsafe_input(pushed, payload, error):
    """
    Отклоняет чужую ветку, неверный remote, флаги и принудительную отправку
    """
    client, *_ = pushed
    response = push(client, **payload)
    assert response["status"] == "failed"
    assert error in response["error"]


def test_push_rejects_protected_and_detached(pushed):
    """
    Защищённую ветку и отсоединённый HEAD не отправляет
    """
    client, repository, _ = pushed
    git(repository, "switch", "main")
    protected = push(client, branch="main")
    assert "Защищённую" in protected["error"]
    git(repository, "switch", "--detach", "feature")
    detached = push(client, branch="feature")
    assert "текущую ветку" in detached["error"]


def test_push_rejected_by_remote_is_explained(pushed, tmp_path):
    """
    Отставание от удалённой ветки объясняется, перезапись не выполняется
    """
    client, repository, remote = pushed
    assert push(client, branch="feature")["status"] == "succeeded"
    other = tmp_path / "other"
    git(tmp_path, "clone", "-b", "feature", str(remote), str(other))
    git(other, "commit", "--allow-empty", "-m", "remote")
    git(other, "push", "origin", "feature")
    git(repository, "commit", "--allow-empty", "-m", "local")
    git(repository, "fetch", "origin")
    response = push(client, branch="feature")
    assert response["status"] == "failed"
    assert "перезапись не выполняется" in response["error"]


def test_push_rejection_without_fetch_is_explained_by_git_report(pushed, tmp_path):
    """
    Без свежего fetch отставание не видно по состоянию, причину называет отчёт Git
    """
    client, repository, remote = pushed
    assert push(client, branch="feature")["status"] == "succeeded"
    other = tmp_path / "other"
    git(tmp_path, "clone", "-b", "feature", str(remote), str(other))
    git(other, "commit", "--allow-empty", "-m", "remote")
    git(other, "push", "origin", "feature")
    git(repository, "commit", "--allow-empty", "-m", "local")
    response = push(client, branch="feature")
    assert response["status"] == "failed"
    assert "перезапись не выполняется" in response["error"]


def test_push_to_other_remote_reports_destination(pushed, tmp_path_factory):
    """
    Отправка в другой remote не меняет upstream, а отчёт называет, куда ушла ветка
    """
    client, repository, _ = pushed
    assert push(client, branch="feature")["status"] == "succeeded"
    backup = tmp_path_factory.mktemp("backup")
    git(backup, "init", "--bare", "-b", "main", "--template=")
    git(repository, "remote", "add", "backup", str(backup))
    response = push(client, branch="feature", remote="backup", set_upstream=False)
    assert response["status"] == "succeeded", response
    report = response["result"]["push"]
    assert report["pushed_to"] == "backup/feature"
    assert report["upstream"] == "origin/feature"


def test_push_output_without_done_is_failure():
    """
    Отчёт без отметки Done и без отказа считается сбоем связи с remote
    """
    from services.execution_worker.git_cli import GitOperationError
    from services.execution_worker.git_write import check_push_output

    check_push_output(b"To origin\n=\trefs/heads/f:refs/heads/f\t[up to date]\nDone\n")
    with pytest.raises(GitOperationError, match="доступность remote"):
        check_push_output(b"")
    with pytest.raises(GitOperationError, match="hook declined"):
        check_push_output(b"!\trefs/heads/f:refs/heads/f\t[remote rejected] (hook declined)\n")


def test_push_requires_confirmation(pushed):
    """
    Без подтверждения отправка не выполняется
    """
    client, *_ = pushed
    response = submit(
        client,
        "git_write",
        {"project_id": str(uuid4()), "action": "push", "branch": "feature"},
    )
    assert response["status"] == "failed"


def test_merged_candidates_hash_is_delete_token(repository):
    """
    Хеш кандидата из git_branches с base принимается как expected_hash удаления
    """
    git(repository, "branch", "done")
    client = TestClient(create_app(WorkerConfig(allow_write=True), LocalProjects(repository)))
    project = str(uuid4())
    candidates = submit(client, "git_branches", {"project_id": project, "base": "main"})
    [candidate] = candidates["result"]["branches"]
    assert candidate["name"] == "done"
    deleted = submit(
        client,
        "git_write",
        {
            "project_id": project,
            "confirmed": True,
            "action": "branch_delete",
            "branch": "done",
            "base": "main",
            "expected_hash": candidate["hash"],
        },
    )
    assert deleted["status"] == "succeeded", deleted
