"""
Обзор общей папки с кодом и чтение remote для формы проекта
"""

import shutil

import pytest
from fastapi.testclient import TestClient

from services.execution_worker.config import WorkerConfig
from tests.test_execution_worker import LocalProjects, git, submit, worker_app

HOST_ROOT = r"F:\Code"
JOB_ROOT = r"F:\job"


@pytest.fixture
def code_root(tmp_path):
    """
    Папка с кодом в слоте 1 с репозиторием, обычной, скрытой папкой и файлом
    """
    if shutil.which("git") is None:
        pytest.skip("Требуется Git CLI")
    (tmp_path / "2" / "crm").mkdir(parents=True)
    tmp_path = tmp_path / "1"
    site = tmp_path / "site"
    site.mkdir(parents=True)
    git(site, "init", "-b", "develop", "--template=")
    git(site, "commit", "--allow-empty", "-m", "initial")
    git(site, "remote", "add", "origin", "https://user:secret-token@git.example/team/site.git")
    (tmp_path / "Notes" / "drafts").mkdir(parents=True)
    (tmp_path / ".cache").mkdir()
    (tmp_path / "readme.txt").write_text("x", encoding="utf-8")
    return tmp_path


def client_for(root, host_root=HOST_ROOT):
    """
    Worker с двумя папками с кодом: первая из root, вторая — соседний слот с папкой crm
    """
    config = WorkerConfig(code_roots_host=(host_root, JOB_ROOT), code_root=root.parent)
    return TestClient(worker_app(config, LocalProjects(root)))


def test_code_folders_lists_roots_then_their_folders(code_root):
    """
    Верхний уровень — подключённые папки, внутри — папки по алфавиту без скрытых и файлов
    """
    client = client_for(code_root)

    top = submit(client, "code_folders", {})
    assert top["status"] == "succeeded", top
    assert top["result"] == {
        "root": "",
        "path": "",
        "parent": None,
        "folders": [
            {"name": HOST_ROOT, "path": HOST_ROOT, "repository": False},
            {"name": JOB_ROOT, "path": JOB_ROOT, "repository": False},
        ],
        "truncated": False,
    }
    root = submit(client, "code_folders", {"path": HOST_ROOT})
    assert root["result"] == {
        "root": HOST_ROOT,
        "path": HOST_ROOT,
        "parent": "",
        "folders": [
            {"name": "Notes", "path": r"F:\Code\Notes", "repository": False},
            {"name": "site", "path": r"F:\Code\site", "repository": True},
        ],
        "truncated": False,
    }
    nested = submit(client, "code_folders", {"path": r"f:\code\Notes"})["result"]
    assert nested["parent"] == r"f:\code"
    assert [folder["path"] for folder in nested["folders"]] == [r"f:\code\Notes\drafts"]
    job = submit(client, "code_folders", {"path": JOB_ROOT})["result"]
    assert [folder["path"] for folder in job["folders"]] == [r"F:\job\crm"]


def test_code_folders_uses_forward_slashes_for_posix_root(code_root):
    """
    Для общей папки Linux или macOS пути собираются через прямой слэш
    """
    client = client_for(code_root, "/home/me/code/")
    assert submit(client, "code_folders", {})["result"]["folders"][0]["path"] == "/home/me/code"
    result = submit(client, "code_folders", {"path": "/home/me/code"})["result"]
    assert result["folders"][1]["path"] == "/home/me/code/site"


@pytest.mark.parametrize(
    ("payload", "error"),
    [
        ({"path": r"C:\Windows"}, "вне папок с кодом"),
        ({"path": r"F:\Code\..\secret"}, "вне папок с кодом"),
        ({"path": r"F:\Code\missing"}, "не найдена"),
        ({"path": 5}, "строкой"),
    ],
)
def test_code_folders_rejects_paths_outside_root(code_root, payload, error):
    """
    Выход за пределы общей папки, несуществующая папка и неверный тип отклоняются
    """
    response = submit(client_for(code_root), "code_folders", payload)
    assert response["status"] == "failed"
    assert error in response["error"]


def test_code_folders_requires_code_root(tmp_path):
    """
    Без общей папки Worker объясняет, что её нужно подключить
    """
    client = TestClient(worker_app(WorkerConfig(), LocalProjects(tmp_path)))
    response = submit(client, "code_folders", {})
    assert response["status"] == "failed"
    assert "CODE_ROOT_1" in response["error"]


def test_repository_info_reads_remote_without_credentials(code_root):
    """
    Сведения о репозитории дают адрес remote без токена и основную ветку
    """
    client = client_for(code_root)

    info = submit(client, "repository_info", {"path": r"F:\Code\site"})
    assert info["status"] == "succeeded", info
    assert info["result"] == {
        "repository": True,
        "remote": "https://git.example/team/site.git",
        "default_branch": "develop",
    }
    git(code_root / "site", "branch", "main")
    assert (
        submit(client, "repository_info", {"path": r"F:\Code\site"})["result"]["default_branch"]
        == "main"
    )
    plain = submit(client, "repository_info", {"path": r"F:\Code\Notes"})["result"]
    assert plain == {"repository": False, "remote": None, "default_branch": None}


def test_repository_info_without_remote(code_root):
    """
    Репозиторий без remote возвращает пустой адрес и текущую ветку
    """
    git(code_root / "site", "remote", "remove", "origin")
    info = submit(client_for(code_root), "repository_info", {"path": r"F:\Code\site"})["result"]
    assert info == {"repository": True, "remote": None, "default_branch": "develop"}


@pytest.mark.parametrize(
    ("path", "error"),
    [
        (r"F:\Code\missing", "Папка не найдена"),
        (r"Z:\no\such\folder", "вне папок с кодом, подключённых к стенду"),
    ],
)
def test_repository_info_rejects_folder_before_project_save(code_root, path, error):
    """
    Форма проекта проверяет папку перед сохранением: несуществующая и чужая отклоняются
    """
    response = submit(client_for(code_root), "repository_info", {"path": path})
    assert response["status"] == "failed"
    assert error in response["error"]
    assert "Worker" not in response["error"]
