"""
Проверки раздела «Перенос данных»: HTTP-сервис экспортера, задания, каталог архивов
и сборка установщика из git-репозитория
"""

import asyncio
import hashlib
import importlib
import os
import shutil
import subprocess
import sys
import threading
import zipfile
from datetime import UTC, datetime, timedelta
from http import HTTPStatus

import httpx
import pytest

from services.common.backup_format.crypto import MAGIC
from services.common.constant.enums import TaskStatus
from services.exporter import library as library_module
from services.exporter.config import ExporterSettings
from services.exporter.installer import (
    CHECKSUMS_FILE,
    INSTALLER_SOURCES,
    LAUNCHER,
    DirtyTreeError,
    GitRepository,
    InstallerBuilder,
    InstallerError,
)
from services.exporter.jobs import INTERNAL_ERROR, JobBusyError, JobKind, JobRunner
from services.exporter.library import (
    DEFAULT_MAX_UPLOAD_BYTES,
    FREE_SPACE_RESERVE_BYTES,
    ExportLibrary,
    NoSpaceError,
    StoredFileNotFoundError,
    UploadRejectedError,
    UploadTooLargeError,
)
from services.exporter.main import ExporterComponents, create_app
from tests.test_exporter import (  # noqa: F401 — fast_kdf подключается как фикстура
    BLOCKS,
    PASSPHRASE,
    FakeExchange,
    fast_kdf,
    make_service,
)

INSTALLER_FILES = dict.fromkeys(INSTALLER_SOURCES, "файл установщика\n") | {
    "scripts/windows/install-octopus.ps1": "Write-Host 'установка'\n",
    "scripts/windows/OctopusBlocks.psm1": "function Get-X {}\n",
    "scripts/windows/OctopusGit.psm1": "function Get-Y {}\n",
    "scripts/windows/blocks.json": '{"core": {}}\n',
}
NOW = datetime(2026, 12, 17, 12, 0, tzinfo=UTC)
JOB_WAIT_SECONDS = 10

pytestmark = pytest.mark.anyio


class ExpectedError(Exception):
    """
    Понятная пользователю ошибка задания
    """


def git(root, *args):
    """
    Выполнить git в тестовом репозитории
    """
    subprocess.run(
        ["git", "-c", "user.name=test", "-c", "user.email=test@example.com", *args],
        cwd=root,
        check=True,
        capture_output=True,
    )


@pytest.fixture
def repository(tmp_path):
    """
    Репозиторий с установщиком в коммите и чистой рабочей копией
    """
    root = tmp_path / "repo"
    for name, text in INSTALLER_FILES.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(text.encode("utf-8"))
    (root / ".gitignore").write_text("/exports/\n", "utf-8")
    git(root, "init", "-q")
    git(root, "-c", "core.autocrlf=false", "add", ".")
    git(root, "commit", "-q", "-m", "init")
    return root


def clock_from(start):
    """
    Часы, которые с каждым вызовом идут на секунду вперёд
    """
    ticks = iter(start + timedelta(seconds=step) for step in range(1000))
    return lambda: next(ticks)


def read_package(path):
    """
    Содержимое zip установщика: имя → байты
    """
    with zipfile.ZipFile(path) as package:
        return {name: package.read(name) for name in package.namelist()}


# --- сборка установщика


def test_installer_contains_code_installer_and_checksums(repository, tmp_path):
    """
    Установщик содержит код коммита, файлы установщика той же версии и верные суммы
    """
    builder = InstallerBuilder(GitRepository(repository), tmp_path / "exports", clock_from(NOW))

    built = builder.build(data_archive=None, allow_dirty=False)

    files = read_package(built.path)
    assert built.path.name.startswith("octopus-installer-20261217-120000-")
    assert set(files) == {
        "app.zip",
        "install-octopus.ps1",
        "uninstall-octopus.ps1",
        "setup-octopus.ps1",
        "setup-octopus.xaml",
        "octopus.ico",
        "OctopusSetup.psm1",
        "OctopusDocker.psm1",
        "OctopusBlocks.psm1",
        "OctopusGit.psm1",
        "blocks.json",
        "install.cmd",
        CHECKSUMS_FILE,
    }
    assert files["install-octopus.ps1"] == "Write-Host 'установка'\r\n".encode()
    assert files["install.cmd"].decode("utf-8") == LAUNCHER
    lines = files[CHECKSUMS_FILE].decode("ascii").splitlines()
    sums = dict(reversed(line.split("  ", 1)) for line in lines)
    assert set(sums) == set(files) - {CHECKSUMS_FILE}
    assert all(hashlib.sha256(files[name]).hexdigest() == digest for name, digest in sums.items())
    assert built.changes == () and built.data is None
    assert not list((tmp_path / "exports").glob("*.part"))


def test_installer_refuses_uncommitted_changes_unless_allowed(repository, tmp_path):
    """
    Новые и изменённые файлы не попадут в установщик: без разрешения сборка не идёт
    """
    (repository / "new.txt").write_text("новый файл", "utf-8")
    builder = InstallerBuilder(GitRepository(repository), tmp_path / "exports", clock_from(NOW))

    with pytest.raises(DirtyTreeError, match="new.txt"):
        builder.build(data_archive=None, allow_dirty=False)
    built = builder.build(data_archive=None, allow_dirty=True)

    assert built.changes == ("?? new.txt",)
    assert "new.txt" not in zipfile.ZipFile(built.path).namelist()


def test_installer_carries_data_archive(repository, tmp_path):
    """
    Архив данных лежит в папке data и входит в суммы
    """
    archive = tmp_path / "octopus-export-20261217-110000.cexp"
    archive.write_bytes(MAGIC + b"data")
    builder = InstallerBuilder(GitRepository(repository), tmp_path / "exports", clock_from(NOW))

    built = builder.build(data_archive=archive, allow_dirty=False)

    files = read_package(built.path)
    assert files[f"data/{archive.name}"] == MAGIC + b"data"
    assert f"  data/{archive.name}" in files[CHECKSUMS_FILE].decode("ascii")
    assert built.data == archive.name


def test_installer_needs_installer_files_in_commit(repository, tmp_path):
    """
    Коммит без файлов установщика не даёт рабочего установщика
    """
    git(repository, "rm", "-q", "scripts/windows/blocks.json")
    git(repository, "commit", "-q", "-m", "drop")
    builder = InstallerBuilder(GitRepository(repository), tmp_path / "exports", clock_from(NOW))

    with pytest.raises(InstallerError, match="blocks.json. Закоммить изменения"):
        builder.build(data_archive=None, allow_dirty=False)
    assert not list((tmp_path / "exports").iterdir())


def test_git_errors_are_reported(tmp_path):
    """
    Сбой git даёт понятную ошибку с текстом git, а не падение
    """

    def run(command, **kwargs):
        """
        git, который не нашёл репозиторий
        """
        return subprocess.CompletedProcess(command, 128, "", "fatal: not a git repository\n")

    with pytest.raises(InstallerError, match="git rev-parse: fatal: not a git repository"):
        GitRepository(tmp_path, run=run).state()


# --- каталог архивов


async def chunks(*parts):
    """
    Тело запроса частями
    """
    for part in parts:
        yield part


def make_library(tmp_path):
    """
    Каталог архивов во временной папке
    """
    service, settings = make_service(tmp_path, "stand", FakeExchange([]), BLOCKS)
    return ExportLibrary(settings.archive_storage(), clock_from(NOW)), settings


async def test_upload_keeps_standard_name_and_renames_others(tmp_path):
    """
    Стандартное свободное имя сохраняется, иначе архив получает имя по времени загрузки
    """
    library, _ = make_library(tmp_path)
    name = "octopus-export-20261201-080000.cexp"

    kept = await library.save_upload(name, chunks(MAGIC[:3], MAGIC[3:], b"rest"))
    again = await library.save_upload(name, chunks(MAGIC, b"other"))
    renamed = await library.save_upload("с флешки.cexp", chunks(MAGIC))

    assert kept.name == name and kept.size == len(MAGIC) + 4
    assert again.name == "octopus-export-20261217-120000.cexp"
    assert renamed.name == "octopus-export-20261217-120001.cexp"
    assert (library.directory / name).read_bytes() == MAGIC + b"rest"


async def test_upload_rejects_foreign_file(tmp_path):
    """
    Файл без заголовка архива «Осьминога» не сохраняется
    """
    library, _ = make_library(tmp_path)

    with pytest.raises(UploadRejectedError):
        await library.save_upload("octopus-export-20261201-080000.cexp", chunks(b"PK\x03\x04"))

    assert library.files() == []
    assert not list(library.directory.iterdir())


async def test_upload_stops_on_foreign_head_without_reading_rest(tmp_path):
    """
    Чужой файл отклоняется по первым байтам: остаток тела не читается и не пишется
    """
    library, _ = make_library(tmp_path)
    read: list[bytes] = []

    async def body():
        for part in (b"PK\x03\x04", b"x" * 1024, b"y" * 1024):
            read.append(part)
            yield part

    with pytest.raises(UploadRejectedError):
        await library.save_upload("x.cexp", body())

    assert read == [b"PK\x03\x04"]
    assert not list(library.directory.iterdir())


async def test_upload_stops_at_size_limit_and_removes_partial_file(tmp_path):
    """
    Архив больше EXPORT_MAX_UPLOAD_BYTES обрывается на пределе, временный файл удаляется
    """
    _, settings = make_library(tmp_path)
    library = ExportLibrary(settings.archive_storage(), clock_from(NOW), max_upload_bytes=32)

    with pytest.raises(UploadTooLargeError):
        await library.save_upload("x.cexp", chunks(MAGIC, b"a" * 16, b"b" * 16, b"c" * 16))

    assert not list(library.directory.iterdir())


async def test_upload_refuses_when_disk_is_almost_full(tmp_path, monkeypatch):
    """
    Загрузка не съедает запас свободного места на диске
    """
    library, _ = make_library(tmp_path)
    usage = shutil.disk_usage(tmp_path)
    full = usage._replace(free=FREE_SPACE_RESERVE_BYTES + 8)
    monkeypatch.setattr(library_module.shutil, "disk_usage", lambda _path: full)

    with pytest.raises(NoSpaceError):
        await library.save_upload("x.cexp", chunks(MAGIC, b"more than eight bytes"))

    assert not list(library.directory.iterdir())


def test_max_upload_bytes_comes_from_environment(tmp_path):
    """
    Предел загрузки задаётся EXPORT_MAX_UPLOAD_BYTES и должен быть положительным
    """
    stand = {"POSTGRES_DB": "octopus", "POSTGRES_USER": "admin", "POSTGRES_PASSWORD": "x"}
    assert ExporterSettings.from_env(stand).max_upload_bytes == DEFAULT_MAX_UPLOAD_BYTES
    limited = stand | {"EXPORT_MAX_UPLOAD_BYTES": "1024"}
    assert ExporterSettings.from_env(limited).max_upload_bytes == 1024
    with pytest.raises(ValueError):
        ExporterSettings.from_env(stand | {"EXPORT_MAX_UPLOAD_BYTES": "0"})


@pytest.mark.parametrize(
    "name",
    ["../secrets/postgres_password", "octopus-export-20261201-080000.cexp.part", "notes.txt"],
)
def test_library_gives_access_only_to_archives_and_installers(tmp_path, name):
    """
    Через каталог нельзя прочитать или удалить ничего, кроме архивов и установщиков
    """
    library, _ = make_library(tmp_path)
    library.directory.mkdir(parents=True, exist_ok=True)
    (library.directory / "notes.txt").write_text("личное", "utf-8")

    with pytest.raises(StoredFileNotFoundError):
        library.path(name)
    with pytest.raises(StoredFileNotFoundError):
        library.delete(name)
    assert (library.directory / "notes.txt").exists()


async def test_concurrent_uploads_with_same_name_do_not_mix(tmp_path):
    """
    Две загрузки с одинаковым именем пишутся в разные временные файлы и не смешиваются
    """
    library, _ = make_library(tmp_path)
    name = "octopus-export-20261201-080000.cexp"
    first_started, release = asyncio.Event(), asyncio.Event()

    async def slow():
        """
        Первая загрузка ждёт, пока вторая запишется целиком
        """
        yield MAGIC
        first_started.set()
        await release.wait()
        yield b"first"

    async def second():
        """
        Вторая загрузка начинается, когда первая уже пишет файл
        """
        await first_started.wait()
        stored = await library.save_upload(name, chunks(MAGIC, b"second"))
        release.set()
        return stored

    first, other = await asyncio.gather(library.save_upload(name, slow()), second())

    contents = {
        stored.name: (library.directory / stored.name).read_bytes() for stored in (first, other)
    }
    assert contents == {name: MAGIC + b"second", first.name: MAGIC + b"first"}
    assert first.name != name
    assert not list(library.directory.glob("*.part"))


def test_stale_temporary_files_are_removed_and_fresh_kept(tmp_path):
    """
    Брошенные загрузка и сборка установщика старше суток удаляются, свежие и архивы остаются
    """
    library, _ = make_library(tmp_path)
    directory = library.directory
    directory.mkdir(parents=True)
    old = (NOW - timedelta(days=2)).timestamp()
    stale = [directory / ".upload-x.part", directory / "octopus-installer-x.zip.part"]
    for path in stale:
        path.write_bytes(b"x")
        os.utime(path, (old, old))
    work = directory / ".installer-abc"
    (work / "app.zip").parent.mkdir()
    (work / "app.zip").write_bytes(b"zip")
    os.utime(work, (old, old))
    fresh = directory / ".upload-fresh.part"
    fresh.write_bytes(b"x")
    os.utime(fresh, (NOW.timestamp(), NOW.timestamp()))
    archive = directory / "octopus-export-20261101-080000.cexp"
    archive.write_bytes(MAGIC)
    os.utime(archive, (old, old))

    removed = library.remove_stale()

    assert set(removed) == {*stale, work}
    assert fresh.exists() and archive.exists() and not work.exists()


def test_cli_imports_without_web_server(monkeypatch):
    """
    Команды экспорта и импорта не тянут uvicorn: он нужен только команде serve
    """
    monkeypatch.setitem(sys.modules, "uvicorn", None)
    monkeypatch.delitem(sys.modules, "services.exporter.__main__", raising=False)

    cli = importlib.import_module("services.exporter.__main__")

    assert callable(cli.main)


# --- задания


def wait_for(runner, job_id):
    """
    Дождаться конца задания
    """
    deadline = datetime.now(UTC) + timedelta(seconds=JOB_WAIT_SECONDS)
    while runner.get(job_id).status in (TaskStatus.QUEUED, TaskStatus.RUNNING):
        assert datetime.now(UTC) < deadline, "задание не закончилось"
        threading.Event().wait(0.01)
    return runner.get(job_id)


def test_runner_runs_one_job_at_a_time_and_reports_errors():
    """
    Второе задание не принимается, пока идёт первое; ошибки видны в итоге
    """
    runner = JobRunner((ExpectedError,))
    release = threading.Event()
    try:
        first = runner.submit(JobKind.EXPORT, "долгое", lambda: release.wait(5) and "готово")
        with pytest.raises(JobBusyError):
            runner.submit(JobKind.INSPECT, "второе", lambda: None)
        release.set()
        assert wait_for(runner, first.id).result == "готово"

        def expected():
            raise ExpectedError("понятная причина")

        def unexpected():
            raise RuntimeError("секрет внутри трассировки")

        failed = wait_for(runner, runner.submit(JobKind.IMPORT, "ошибка", expected).id)
        crashed = wait_for(runner, runner.submit(JobKind.IMPORT, "падение", unexpected).id)
    finally:
        release.set()
        runner.shutdown()

    assert failed.status is TaskStatus.FAILED and failed.error == "понятная причина"
    assert crashed.status is TaskStatus.FAILED and crashed.error == INTERNAL_ERROR
    assert [job.title for job in runner.jobs()] == ["падение", "ошибка", "долгое"]


# --- HTTP-сервис


@pytest.fixture
async def api(tmp_path, repository):
    """
    HTTP-сервис экспортера со стендом в памяти и тестовым репозиторием
    """
    database = FakeExchange(["credentials", "diary"], {"1": "k1"})
    service, settings = make_service(tmp_path, "stand", database, BLOCKS)
    (settings.secrets_dir / "credentials_keys").write_text("k1:" + "A" * 43 + "=", "utf-8")
    clock = clock_from(NOW)
    runner = JobRunner((Exception,))
    components = ExporterComponents(
        service=service,
        library=ExportLibrary(settings.archive_storage(), clock, lambda: runner.busy),
        runner=runner,
        builder=InstallerBuilder(GitRepository(repository), settings.export_dir, clock),
    )
    app = create_app(lambda: components)
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client,
    ):
        yield client


async def finished(client, job):
    """
    Дождаться конца задания через API
    """
    for _ in range(JOB_WAIT_SECONDS * 100):
        current = (await client.get(f"/exporter/jobs/{job['id']}")).json()
        if current["status"] not in ("queued", "running"):
            return current
        await asyncio.sleep(0.01)
    raise AssertionError("задание не закончилось")


async def test_api_exports_inspects_and_imports_archive(api):
    """
    Из раздела делается всё: выгрузка, проверка, подсчёт импорта и скачивание
    """
    blocks = (await api.get("/exporter/blocks")).json()
    short = await api.post("/exporter/jobs", json={"kind": "export", "passphrase": "короткий"})
    created = await api.post(
        "/exporter/jobs", json={"kind": "export", "passphrase": PASSPHRASE, "blocks": ["diary"]}
    )
    exported = await finished(api, created.json())
    archive = exported["archive"]
    inspected = await finished(
        api,
        (
            await api.post(
                "/exporter/jobs",
                json={"kind": "inspect", "archive": archive, "passphrase": PASSPHRASE},
            )
        ).json(),
    )
    dry_run = await finished(
        api,
        (
            await api.post(
                "/exporter/jobs",
                json={"kind": "import", "archive": archive, "passphrase": PASSPHRASE},
            )
        ).json(),
    )
    download = await api.get(f"/exporter/files/{archive}")
    files = (await api.get("/exporter/files")).json()
    jobs = (await api.get("/exporter/jobs")).text

    assert {block["name"]: block["installed"] for block in blocks} == {
        "credentials": True,
        "diary": True,
        "wishlist": False,
    }
    assert short.status_code == HTTPStatus.UNPROCESSABLE_ENTITY
    assert created.status_code == HTTPStatus.ACCEPTED
    assert exported["status"] == "succeeded" and exported["title"] == "Выгрузка: diary"
    assert [block["name"] for block in inspected["manifest"]["blocks"]] == ["diary"]
    assert dry_run["report"]["dry_run"] is True
    assert dry_run["report"]["blocks"][0]["tables"][0]["offered"] == 1
    assert download.content.startswith(MAGIC)
    assert archive in download.headers["content-disposition"]
    assert [(item["name"], item["kind"]) for item in files] == [(archive, "archive")]
    assert PASSPHRASE not in jobs


async def test_api_uploads_builds_installer_and_deletes_files(api):
    """
    Архив с другого стенда загружается, установщик собирается с ним, файлы удаляются
    """
    uploaded = await api.post(
        "/exporter/files", params={"name": "архив.cexp"}, content=MAGIC + b"data"
    )
    rejected = await api.post("/exporter/files", params={"name": "x.cexp"}, content=b"zip")
    source = (await api.get("/exporter/installer")).json()
    archive = uploaded.json()["name"]
    built = await finished(
        api,
        (await api.post("/exporter/jobs", json={"kind": "installer", "archive": archive})).json(),
    )
    installer = built["installer"]["name"]
    missing = await api.post(
        "/exporter/jobs", json={"kind": "inspect", "archive": "нет.cexp", "passphrase": "x"}
    )
    deleted = await api.delete(f"/exporter/files/{installer}")
    outside = await api.delete("/exporter/files/..%2Fsecrets")

    assert uploaded.status_code == HTTPStatus.CREATED
    assert rejected.status_code == HTTPStatus.UNPROCESSABLE_ENTITY
    assert source["available"] is True and source["changes"] == []
    assert built["status"] == "succeeded" and built["installer"]["data"] == archive
    assert missing.status_code == HTTPStatus.NOT_FOUND
    assert deleted.status_code == HTTPStatus.NO_CONTENT
    assert outside.status_code == HTTPStatus.NOT_FOUND
    names = [item["name"] for item in (await api.get("/exporter/files")).json()]
    assert names == [archive]


async def test_api_rejects_second_job_while_first_runs(api, monkeypatch):
    """
    Пока идёт задание, второе не ставится: выгрузка и импорт не мешают друг другу
    """
    release = threading.Event()
    monkeypatch.setattr(
        "services.exporter.installer.InstallerBuilder.build",
        lambda self, **kwargs: release.wait(5),
    )
    first = await api.post("/exporter/jobs", json={"kind": "installer"})
    second = await api.post("/exporter/jobs", json={"kind": "installer"})
    release.set()
    await finished(api, first.json())

    assert second.status_code == HTTPStatus.CONFLICT


async def test_api_keeps_files_while_job_runs(api, monkeypatch):
    """
    Пока идёт задание, файлы не удаляются: задание может читать именно этот архив
    """
    uploaded = (
        await api.post("/exporter/files", params={"name": "архив.cexp"}, content=MAGIC)
    ).json()
    release = threading.Event()
    monkeypatch.setattr(
        "services.exporter.installer.InstallerBuilder.build",
        lambda self, **kwargs: release.wait(5),
    )
    job = await api.post("/exporter/jobs", json={"kind": "installer", "archive": uploaded["name"]})
    refused = await api.delete(f"/exporter/files/{uploaded['name']}")
    release.set()
    await finished(api, job.json())
    deleted = await api.delete(f"/exporter/files/{uploaded['name']}")

    assert refused.status_code == HTTPStatus.CONFLICT
    assert deleted.status_code == HTTPStatus.NO_CONTENT
