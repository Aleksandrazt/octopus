"""
Сборка установщика для переноса «Осьминога» на другой компьютер с Windows

Установщик — один zip, внутри:
    app.zip                 закоммиченный код (git archive HEAD), без .env, секретов,
                            копий и всего, что указано в .gitignore
    data/<архив>.cexp       необязательно: зашифрованный архив данных экспортера
    install-octopus.ps1,
    uninstall-octopus.ps1,
    setup-octopus.*,
    Octopus*.psm1,
    blocks.json             установщик с окном и каталог блоков той же версии, что и код
    install.cmd             открывает окно установки, а с ключами ставит в консоли
    checksums.sha256        SHA-256 всех файлов в формате sha256sum
"""

import hashlib
import subprocess
import tempfile
import zipfile
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path, PurePosixPath
from typing import Final, Protocol

INSTALLER_PREFIX: Final = "octopus-installer-"
INSTALLER_SUFFIX: Final = ".zip"
TIMESTAMP_FORMAT: Final = "%Y%m%d-%H%M%S"
APP_ARCHIVE: Final = "app.zip"
DATA_DIR: Final = "data"
CHECKSUMS_FILE: Final = "checksums.sha256"
LAUNCHER_FILE: Final = "install.cmd"
# Файлы установщика берутся из app.zip, поэтому всегда совпадают по версии с кодом
INSTALLER_SOURCES: Final = (
    "scripts/windows/install-octopus.ps1",
    "scripts/windows/uninstall-octopus.ps1",
    "scripts/windows/setup-octopus.ps1",
    "scripts/windows/setup-octopus.xaml",
    "scripts/windows/octopus.ico",
    "scripts/windows/OctopusSetup.psm1",
    "scripts/windows/OctopusDocker.psm1",
    "scripts/windows/OctopusBlocks.psm1",
    "scripts/windows/OctopusGit.psm1",
    "scripts/windows/blocks.json",
)
# Без распаковки Проводник запускает install.cmd из временной папки, где остальных файлов нет
LAUNCHER: Final = (
    "@echo off\r\n"
    "chcp 65001 >nul\r\n"
    'if not exist "%~dp0setup-octopus.ps1" goto unpack\r\n'
    'if not "%~1"=="" goto console\r\n'
    'start "" powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -WindowStyle Hidden '
    '-File "%~dp0setup-octopus.ps1"\r\n'
    "exit /b\r\n"
    ":console\r\n"
    'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-octopus.ps1" %*\r\n'
    "pause\r\n"
    "exit /b\r\n"
    ":unpack\r\n"
    "echo Сначала распакуй весь zip в обычную папку, затем запусти install.cmd из неё\r\n"
    "pause\r\n"
)
HASH_CHUNK: Final = 2**20
GIT_SECONDS: Final = 600


class InstallerError(Exception):
    """
    Установщик не собран: нет репозитория, git не сработал или код не тот
    """


class DirtyTreeError(InstallerError):
    """
    В рабочей копии есть изменения, которые не попадут в установщик
    """

    def __init__(self, changes: tuple[str, ...]) -> None:
        """
        Запомнить изменения для отчёта
        """
        super().__init__(
            "Есть незакоммиченные изменения, в установщик они не попадут: " + ", ".join(changes)
        )
        self.changes = changes


@dataclass(frozen=True, slots=True)
class SourceState:
    """
    Из какого коммита соберётся установщик и что в рабочей копии в него не попадёт
    """

    commit: str
    changes: tuple[str, ...]


class SourceRepository(Protocol):
    """
    Откуда установщик берёт код
    """

    def state(self) -> SourceState:
        """
        Текущий коммит и незакоммиченные изменения
        """

    def archive(self, target: Path) -> None:
        """
        Записать код текущего коммита в zip
        """


type Runner = Callable[..., subprocess.CompletedProcess[str]]


class GitRepository:
    """
    Код из git-репозитория, смонтированного в контейнер только для чтения

    Репозиторий принадлежит пользователю Windows, поэтому он явно объявлен
    безопасным. Переводы строк приводятся к CRLF, как в рабочей копии Windows.
    """

    def __init__(self, root: Path, *, run: Runner = subprocess.run) -> None:
        """
        Запомнить корень репозитория и способ запуска git
        """
        self._root = root
        self._run = run

    def state(self) -> SourceState:
        """
        Короткий хеш HEAD и строки git status --porcelain
        """
        commit = self._git("rev-parse", "--short", "HEAD").strip()
        changes = tuple(line for line in self._git("status", "--porcelain").splitlines() if line)
        return SourceState(commit, changes)

    def archive(self, target: Path) -> None:
        """
        Упаковать HEAD в zip
        """
        self._git("archive", "--format=zip", f"--output={target}", "HEAD")

    def _git(self, *args: str) -> str:
        """
        Выполнить команду git и вернуть её вывод
        """
        command = [
            "git",
            "-c",
            f"safe.directory={self._root}",
            "-c",
            "core.autocrlf=true",
            "-C",
            str(self._root),
            *args,
        ]
        try:
            result = self._run(
                command, capture_output=True, text=True, timeout=GIT_SECONDS, check=False
            )
        except (OSError, subprocess.TimeoutExpired) as error:
            raise InstallerError(f"git {args[0]} не выполнился: {error}") from error
        if result.returncode != 0:
            raise InstallerError(f"git {args[0]}: {result.stderr.strip()}")
        return result.stdout


@dataclass(frozen=True, slots=True)
class BuiltInstaller:
    """
    Собранный установщик
    """

    path: Path
    commit: str
    changes: tuple[str, ...]
    data: str | None


class InstallerBuilder:
    """
    Собирает установщик в каталог архивов, откуда его можно скачать
    """

    def __init__(
        self, repository: SourceRepository, directory: Path, clock: Callable[[], datetime]
    ) -> None:
        """
        Запомнить источник кода, каталог установщиков и часы
        """
        self._repository = repository
        self._directory = directory
        self._clock = clock

    def status(self) -> SourceState:
        """
        Из какого коммита соберётся установщик
        """
        return self._repository.state()

    def build(self, *, data_archive: Path | None, allow_dirty: bool) -> BuiltInstaller:
        """
        Собрать установщик; zip пишется во временный файл и получает имя только целиком

        allow_dirty разрешает собрать установщик при незакоммиченных изменениях:
        они в него не попадут и перечисляются в итоге.
        """
        state = self._repository.state()
        if state.changes and not allow_dirty:
            raise DirtyTreeError(state.changes)
        self._directory.mkdir(parents=True, exist_ok=True)
        path = self._new_path(state.commit)
        partial = path.with_name(path.name + ".part")
        try:
            with tempfile.TemporaryDirectory(dir=self._directory, prefix=".installer-") as work:
                members = self._collect(Path(work), data_archive)
                _write_package(partial, members)
            partial.replace(path)
        except BaseException:
            partial.unlink(missing_ok=True)
            raise
        return BuiltInstaller(
            path, state.commit, state.changes, data_archive.name if data_archive else None
        )

    def _collect(self, work: Path, data_archive: Path | None) -> dict[str, Path]:
        """
        Подготовить файлы установщика: путь внутри zip → файл на диске
        """
        app = work / APP_ARCHIVE
        self._repository.archive(app)
        members = {APP_ARCHIVE: app}
        with zipfile.ZipFile(app) as source:
            for name in INSTALLER_SOURCES:
                target = work / PurePosixPath(name).name
                try:
                    target.write_bytes(source.read(name))
                except KeyError:
                    raise InstallerError(
                        f"В последнем коммите нет файла {name}. "
                        "Закоммить изменения и собери установщик снова"
                    ) from None
                members[target.name] = target
        launcher = work / LAUNCHER_FILE
        launcher.write_bytes(LAUNCHER.encode("utf-8"))
        members[LAUNCHER_FILE] = launcher
        if data_archive is not None:
            members[f"{DATA_DIR}/{data_archive.name}"] = data_archive
        return members

    def _new_path(self, commit: str) -> Path:
        """
        Имя установщика с временем и коммитом; при совпадении секунды добавляется номер
        """
        stem = f"{INSTALLER_PREFIX}{self._clock().strftime(TIMESTAMP_FORMAT)}-{commit}"
        path = self._directory / f"{stem}{INSTALLER_SUFFIX}"
        number = 1
        while path.exists():
            number += 1
            path = self._directory / f"{stem}-{number}{INSTALLER_SUFFIX}"
        return path


def _write_package(target: Path, members: Mapping[str, Path]) -> None:
    """
    Записать zip установщика с суммами SHA-256

    Код и архив данных уже сжаты или зашифрованы, поэтому кладутся без сжатия.
    """
    checksums = "".join(f"{_sha256(members[name])}  {name}\n" for name in sorted(members))
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as package:
        for name, path in members.items():
            stored = name == APP_ARCHIVE or name.startswith(f"{DATA_DIR}/")
            package.write(path, name, zipfile.ZIP_STORED if stored else zipfile.ZIP_DEFLATED)
        package.writestr(CHECKSUMS_FILE, checksums)


def _sha256(path: Path) -> str:
    """
    SHA-256 файла частями, чтобы большой архив данных не читался в память целиком
    """
    digest = hashlib.sha256()
    with path.open("rb") as source:
        while chunk := source.read(HASH_CHUNK):
            digest.update(chunk)
    return digest.hexdigest()
