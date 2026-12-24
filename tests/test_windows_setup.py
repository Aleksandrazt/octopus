"""
Поиск, выбор папки и удаление «Осьминога» скриптами Windows

Docker подменяется командой, которая пишет вызовы в файл, а ключ реестра — временным,
поэтому тесты не видят ни настоящий стенд, ни его ярлыки.
"""

import json
import subprocess
import sys
import uuid
from pathlib import Path

import pytest

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts" / "windows"
FAKE_DOCKER = """
import json, pathlib, sys
sys.stdout.reconfigure(encoding="utf-8")
home = pathlib.Path(__file__).parent
args = sys.argv[1:]
with (home / "calls.jsonl").open("a", encoding="utf-8") as calls:
    calls.write(json.dumps(args) + "\\n")
answers = json.loads((home / "answers.json").read_text("utf-8"))
for line in answers.get(" ".join(args[:2]), []):
    print(line)
"""
TIMEOUT_SECONDS = 120

pytestmark = pytest.mark.skipif(sys.platform != "win32", reason="скрипты только для Windows")


class Setup:
    """
    Модуль OctopusSetup с подменённым Docker и своим ключом реестра
    """

    def __init__(self, home):
        """
        Создать поддельный docker и имя временного ключа
        """
        self.key = rf"HKCU:\Software\OctopusTest-{uuid.uuid4().hex}"
        self.bin = home / "bin"
        self.bin.mkdir()
        (self.bin / "docker.py").write_text(FAKE_DOCKER, "utf-8")
        (self.bin / "docker.cmd").write_text(
            f'@"{sys.executable}" "%~dp0docker.py" %*\r\n', "utf-8"
        )
        self.answers({})

    def answers(self, answers):
        """
        Что печатает docker: первые два аргумента → строки
        """
        (self.bin / "answers.json").write_text(json.dumps(answers), "utf-8")

    def calls(self):
        """
        Вызовы docker по порядку
        """
        path = self.bin / "calls.jsonl"
        return [json.loads(line) for line in path.read_text("utf-8").splitlines()]

    def run(self, command, **variables):
        """
        Выполнить команду PowerShell после загрузки модуля
        """
        script = self.bin / "run.ps1"
        values = "".join(f"${name} = '{value}'\n" for name, value in variables.items())
        script.write_text(
            "$ErrorActionPreference = 'Stop'\n"
            "[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)\n"
            "Remove-Item Env:COMPOSE_PROJECT_NAME -ErrorAction SilentlyContinue\n"
            f"$env:PATH = '{self.bin};' + $env:PATH\n"
            f"$module = Import-Module '{SCRIPTS / 'OctopusSetup.psm1'}' -PassThru\n"
            f"& $module {{ $script:UninstallKey = '{self.key}'; $script:ShortcutFolders = @() }}\n"
            f"{values}try {{ {command} }}\n"
            'catch { Write-Output "ОШИБКА: $($_.Exception.Message)"; exit 1 }\n',
            "utf-8-sig",
        )
        return subprocess.run(
            ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(script)],
            capture_output=True,
            encoding="utf-8",
            timeout=TIMEOUT_SECONDS,
            check=False,
        )


@pytest.fixture
def setup(tmp_path):
    """
    Модуль установки; временный ключ реестра удаляется после теста
    """
    instance = Setup(tmp_path)
    yield instance
    subprocess.run(
        ["reg.exe", "delete", instance.key.replace("HKCU:", "HKCU"), "/f"],
        capture_output=True,
        check=False,
    )


@pytest.fixture
def installed(tmp_path):
    """
    Папка с установкой, копией и чужой соседней папкой
    """
    root = tmp_path / "Мои программы" / "octopus"
    (root / "scripts" / "windows").mkdir(parents=True)
    (root / "scripts" / "windows" / "start-octopus.ps1").write_text("", "utf-8")
    (root / "docker-compose.yaml").write_text("name: octopus\n", "utf-8")
    (root / "backups").mkdir()
    (root / "backups" / "copy.bin").write_bytes(b"copy")
    return root


def owned(root):
    """
    Ответы docker для стенда, запущенного из папки root
    """
    return {
        "ps -a": [str(root)],
        "ps -aq": ["c1", "c2"],
        "volume ls": ["octopus_secrets"],
        "network ls": ["n1"],
        "images -q": ["i1", "i1"],
    }


def removals(calls):
    """
    Только команды удаления
    """
    return [call for call in calls if "rm" in call[:2] or call[0] == "rmi"]


def test_target_in_busy_folder_gets_subfolder(setup, tmp_path):
    """
    В занятой папке создаётся подпапка, пустая и новая берутся как есть
    """
    busy, empty = tmp_path / "busy", tmp_path / "empty"
    busy.mkdir()
    empty.mkdir()
    (busy / "file.txt").write_text("x", "utf-8")

    for chosen, expected in (
        (busy, busy / "octopus"),
        (empty, empty),
        (f"{tmp_path / 'new'}\\", tmp_path / "new"),
    ):
        result = setup.run("Resolve-OctopusInstallTarget -Path $path", path=chosen)
        assert result.stdout.strip() == str(expected)


@pytest.mark.parametrize("path", ["octopus", r"\\server\share\octopus", r"C:\Windows\octopus"])
def test_target_rejects_unusable_folder(setup, path):
    """
    Относительный, сетевой и системный пути отклоняются
    """
    assert setup.run("Resolve-OctopusInstallTarget -Path $path", path=path).returncode == 1


def test_uninstall_removes_stand_and_folder_but_keeps_copies(setup, installed):
    """
    Удаляются контейнеры, тома, сети, образы и папка; копии переезжают в соседнюю папку
    """
    setup.answers(owned(installed))

    result = setup.run("Uninstall-Octopus -Root $root -KeepUserFiles", root=installed)

    assert result.returncode == 0, result.stdout + result.stderr
    assert removals(setup.calls()) == [
        ["rm", "-f", "c1", "c2"],
        ["volume", "rm", "octopus_secrets"],
        ["network", "rm", "n1"],
        ["rmi", "-f", "i1"],
    ]
    assert not installed.exists()
    (saved,) = installed.parent.iterdir()
    assert (saved / "backups" / "copy.bin").read_bytes() == b"copy"
    assert "True" not in setup.run(f"Test-Path '{setup.key}'").stdout


def test_uninstall_without_keeping_removes_everything(setup, installed):
    """
    Без сохранения рядом с установкой ничего не остаётся
    """
    setup.answers(owned(installed))

    assert setup.run("Uninstall-Octopus -Root $root", root=installed).returncode == 0
    assert not list(installed.parent.iterdir())


def test_uninstall_refuses_stand_of_another_folder(setup, installed, tmp_path):
    """
    Стенд, запущенный из другой папки, и его данные остаются нетронутыми
    """
    setup.answers(owned(tmp_path / "other"))

    result = setup.run("Uninstall-Octopus -Root $root", root=installed)

    assert result.returncode == 1 and "из другой папки" in result.stdout
    assert installed.exists() and not removals(setup.calls())


def test_uninstall_refuses_volumes_without_known_owner(setup, installed):
    """
    Тома без контейнеров удаляются, только если эта папка записана как установка
    """
    setup.answers(owned(installed) | {"ps -a": [], "ps -aq": []})

    refused = setup.run("Uninstall-Octopus -Root $root", root=installed)
    assert refused.returncode == 1 and not removals(setup.calls())

    allowed = setup.run(
        "Register-OctopusInstallation -Root $root; Uninstall-Octopus -Root $root", root=installed
    )
    assert allowed.returncode == 0 and not installed.exists()


def test_uninstall_keeps_code_of_clone(setup, installed):
    """
    Из клона репозитория удаляется стенд, а код остаётся
    """
    (installed / ".git").mkdir()
    setup.answers(owned(installed))

    assert setup.run("Uninstall-Octopus -Root $root", root=installed).returncode == 0
    assert (installed / "docker-compose.yaml").exists()
    assert ["rm", "-f", "c1", "c2"] in setup.calls()


def test_uninstall_refuses_when_repositories_are_inside(setup, installed):
    """
    Папка с репозиториями внутри установки не удаляется вместе с ней
    """
    (installed / ".env").write_text(f"CODE_ROOT_1={installed / 'code'}\n", "utf-8")
    setup.answers(owned(installed))

    result = setup.run("Uninstall-Octopus -Root $root", root=installed)

    assert result.returncode == 1 and "CODE_ROOT_1" in result.stdout
    assert installed.exists()


def test_uninstall_rejects_foreign_folder(setup, tmp_path):
    """
    Папка без «Осьминога» не удаляется
    """
    folder = tmp_path / "documents"
    folder.mkdir()

    assert setup.run("Uninstall-Octopus -Root $root", root=folder).returncode == 1
    assert folder.exists()


def test_registered_installation_is_found(setup, installed):
    """
    Установка из списка приложений Windows находится первой
    """
    result = setup.run(
        "Register-OctopusInstallation -Root $root; Find-OctopusInstallation", root=installed
    )

    assert result.stdout.strip() == str(installed)


def test_process_arguments_survive_quoting(setup):
    """
    Пробелы, кавычки и черта в конце пути доходят до процесса без изменений
    """
    values = ["D:\\Мои программы\\", 'a "b" c', "plain", "x\\\\"]
    listed = ", ".join(f"'{value}'" for value in values)
    code = "import json,sys;print(json.dumps(sys.argv[1:]))"

    result = setup.run(
        f"$line = ConvertTo-ProcessArguments -Arguments @('-c', '{code}', {listed})\n"
        "$info = New-Object Diagnostics.ProcessStartInfo $python, $line\n"
        "$info.UseShellExecute = $false; $info.RedirectStandardOutput = $true\n"
        "[Diagnostics.Process]::Start($info).StandardOutput.ReadToEnd()",
        python=sys.executable,
    )

    assert json.loads(result.stdout) == values


def test_uninstall_removes_only_own_shortcuts(setup, installed, tmp_path):
    """
    Удаляются ярлыки на скрипты этой папки, ярлыки другой копии остаются
    """
    own, foreign = tmp_path / "own.lnk", tmp_path / "foreign.lnk"
    own.write_bytes(b"")
    foreign.write_bytes(b"")
    other = tmp_path / "other"

    result = setup.run(
        "& $module { param($root, $own, $other, $foreign)\n"
        "function Get-ShortcutFiles {\n"
        "  foreach ($pair in @($own, $root), @($foreign, $other)) {\n"
        "    $script = Join-Path $pair[1] 'scripts\\windows\\start-octopus.ps1'\n"
        '    @{ Path = $pair[0]; Arguments = "-File `"$script`"" }\n'
        "  }\n}\nRemove-RootShortcuts -Root $root } $root $own $other $foreign",
        root=installed,
        own=own,
        other=other,
        foreign=foreign,
    )

    assert result.returncode == 0, result.stdout + result.stderr
    assert not own.exists() and foreign.exists()
