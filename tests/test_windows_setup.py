"""
Поиск, выбор папки и удаление «Осьминога» скриптами Windows

Docker подменяется командой, которая пишет вызовы в файл, а ключ реестра и блокировка запуска —
временными, поэтому тесты не видят ни настоящий стенд, ни его ярлыки.
"""

import json
import shutil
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
WITHOUT_DOCKER = (
    "& (Get-Module OctopusDocker -All) {"
    " function script:Test-OctopusDockerEngine { $false };"
    " function script:Test-OctopusDockerInstalled { $false } }\n"
    "& $module {"
    " function script:Test-OctopusDockerEngine { $false };"
    " function script:Test-OctopusDockerInstalled { $false } }\n"
)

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
            "& (Get-Module OctopusDocker -All) "
            f"{{ $script:StartMutexName = 'Local\\{self.key.rsplit('\\', 1)[1]}' }}\n"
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


def test_busy_folder_stops_uninstall_before_data_is_lost(setup, installed):
    """
    Занятый файл останавливает удаление до потери данных, а стенд запускается снова
    """
    setup.answers(owned(installed) | {"ps -q": ["c1"]})

    with (installed / "docker-compose.yaml").open("rb"):
        result = setup.run("Uninstall-Octopus -Root $root", root=installed)

    assert result.returncode == 1 and "Данные не тронуты" in result.stdout
    calls = setup.calls()
    assert not removals(calls)
    assert calls[-2:] == [["stop", "c1"], ["start", "c1"]]
    assert (installed / "backups" / "copy.bin").exists()
    assert [path.name for path in installed.parent.iterdir()] == ["octopus"]


@pytest.mark.parametrize("locked", ["note.txt", "scripts/windows/zz.txt"])
def test_uninstall_can_be_repeated_after_folder_failure(setup, installed, locked):
    """
    Файл, занятый уже после проверки, не мешает закончить удаление второй попыткой
    """
    (installed / locked).write_text("x", "utf-8")
    setup.answers(owned(installed))

    with (installed / locked).open("rb"):
        failed = setup.run(
            "& $module { function script:Assert-FolderFree { } }\n"
            "Uninstall-Octopus -Root $root -KeepUserFiles",
            root=installed,
        )
    assert failed.returncode == 1 and "повтори удаление" in failed.stdout
    assert setup.run("Find-OctopusInstallation").stdout.strip() == str(installed)

    setup.answers({})
    repeated = setup.run("Uninstall-Octopus -Root $root -KeepUserFiles", root=installed)
    assert repeated.returncode == 0, repeated.stdout
    (saved,) = installed.parent.iterdir()
    assert (saved / "backups" / "copy.bin").read_bytes() == b"copy"
    assert "True" not in setup.run(f"Test-Path '{setup.key}'").stdout


@pytest.mark.parametrize(
    ("backups", "exports", "saved_files"),
    [
        ("./backups", "./BACKUPS", ["backups/copy.bin"]),
        ("./backups", "./backups/exports", ["backups/copy.bin", "backups/exports/a.cexp"]),
        ("./one/files", "./two/files", ["one/files/copy.bin", "two/files/a.cexp"]),
    ],
)
def test_uninstall_keeps_shared_and_nested_folders(setup, installed, backups, exports, saved_files):
    """
    Общая, вложенная и одноимённые папки копий и архивов сохраняются целиком
    """
    for name in saved_files:
        (installed / name).parent.mkdir(parents=True, exist_ok=True)
        (installed / name).write_text(name, "utf-8")
    (installed / ".env").write_text(f"BACKUP_DIR={backups}\nEXPORT_DIR={exports}\n", "utf-8")
    setup.answers(owned(installed))

    result = setup.run("Uninstall-Octopus -Root $root -KeepUserFiles", root=installed)

    assert result.returncode == 0, result.stdout
    (saved,) = installed.parent.iterdir()
    found = [path.relative_to(saved).as_posix() for path in saved.rglob("*") if path.is_file()]
    # Регистр папки берётся из настройки, для Windows это одно и то же имя
    assert sorted(name.lower() for name in found) == saved_files


def test_uninstall_works_when_docker_is_gone(setup, installed):
    """
    Без Docker удаляются папка и запись в списке приложений, команда docker не вызывается
    """
    result = setup.run(WITHOUT_DOCKER + "Uninstall-Octopus -Root $root", root=installed)

    assert result.returncode == 0, result.stdout
    assert "Docker на компьютере не найден" in result.stdout
    assert not installed.exists() and not (setup.bin / "calls.jsonl").exists()
    assert "True" not in setup.run(f"Test-Path '{setup.key}'").stdout


def test_uninstall_does_not_follow_junctions(setup, installed, tmp_path):
    """
    Содержимое папки, подключённой точкой соединения, остаётся
    """
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "file.txt").write_text("x", "utf-8")
    subprocess.run(
        ["cmd.exe", "/c", "mklink", "/J", str(installed / "link"), str(outside)],
        capture_output=True,
        check=True,
    )
    setup.answers(owned(installed))

    assert setup.run("Uninstall-Octopus -Root $root", root=installed).returncode == 0
    assert not installed.exists() and (outside / "file.txt").exists()


@pytest.mark.parametrize("passphrase", ["", "probe-passphrase"])
def test_console_uninstall_warns_about_backup_passphrase(installed, passphrase):
    """
    Консоль предупреждает о пароле копий вне установки, но сам пароль не печатает
    """
    shutil.copytree(SCRIPTS, installed / "scripts" / "windows", dirs_exist_ok=True)
    (installed / ".env").write_text(
        f"BACKUP_DIR=D:/copies\nBACKUP_PASSPHRASE={passphrase}\n", "utf-8"
    )

    # Пустой ответ отменяет удаление, до Docker и реестра дело не доходит
    result = subprocess.run(
        ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File"]
        + [str(installed / "scripts" / "windows" / "uninstall-octopus.ps1"), "-ForWindow"],
        input="\n",
        capture_output=True,
        encoding="utf-8",
        timeout=TIMEOUT_SECONDS,
        check=False,
    )

    assert "Удаление отменено" in result.stdout, result.stdout + result.stderr
    assert ("BACKUP_PASSPHRASE" in result.stdout) == bool(passphrase)
    assert "probe-passphrase" not in result.stdout
    assert (installed / ".env").exists()


@pytest.mark.parametrize(
    ("registered", "expected"),
    [(True, "True False False"), (False, "True False True")],
)
def test_update_keeps_shortcut_choice(setup, installed, registered, expected):
    """
    Отмечены только имеющиеся ярлыки; у прежних версий ярлык «Пуска» предлагается заново
    """
    register = "Register-OctopusInstallation -Root $root\n" if registered else ""

    result = setup.run(
        register + "& $module { param($root) function script:Get-ShortcutFiles {\n"
        "  $script = Join-Path $root 'scripts\\windows\\start-octopus.ps1'\n"
        '  @{ Path = "a.lnk"; Folder = "Desktop"; Arguments = "-File `"$script`"" }\n'
        '  @{ Path = "b.lnk"; Folder = "Startup"; Arguments = "-File `"D:\\other\\x.ps1`"" }\n'
        "} } $root\n"
        "$choice = Get-OctopusShortcutChoice -Root $root\n"
        '"$($choice.Desktop) $($choice.Startup) $($choice.Programs)"',
        root=installed,
    )

    assert result.stdout.strip() == expected, result.stdout + result.stderr


# --- связь папки с git


def git(root, *args):
    """
    Выполнить git в папке и вернуть вывод
    """
    result = subprocess.run(
        ["git", "-c", "user.name=t", "-c", "user.email=t@example.test", "-C", str(root), *args],
        capture_output=True,
        encoding="utf-8",
        check=True,
    )
    return result.stdout.strip()


def commit(root, name, text):
    """
    Записать файл и закоммитить его
    """
    (root / name).write_bytes(text.encode("utf-8"))
    git(root, "add", "-A")
    git(root, "commit", "--quiet", "-m", name)


@pytest.fixture
def released(tmp_path):
    """
    Сервер с кодом «Осьминога» и папка, распакованная из установщика этой версии
    """
    server = tmp_path / "server"
    (server / "scripts" / "windows").mkdir(parents=True)
    git(tmp_path, "init", "--quiet", "--initial-branch=main", str(server))
    git(server, "config", "core.autocrlf", "false")
    (server / "scripts" / "windows" / "start-octopus.ps1").write_bytes(b"start\n")
    (server / ".gitignore").write_bytes(b".env\n*.local\n")
    commit(server, "docker-compose.yaml", "name: octopus\n")
    archive = tmp_path / "app.zip"
    git(
        server, "-c", "core.autocrlf=true", "archive", "--format=zip", f"--output={archive}", "HEAD"
    )
    root = tmp_path / "Мои программы" / "octopus"
    shutil.unpack_archive(archive, root)
    (root / ".env").write_text("OCTOPUS_BLOCKS=diary\n", "utf-8")
    return server, archive, root


GIT_MODULE = f"Import-Module '{SCRIPTS / 'OctopusGit.psm1'}'\n"
CONNECT = (
    GIT_MODULE
    + "Save-OctopusCommit -Root $root -Commit (Get-OctopusArchiveCommit -Path $archive)\n"
    "$r = Connect-OctopusRepository -Root $root -Remote $remote\n"
    '"$($r.Known) $($r.Changes) $($r.Behind)"'
)


def test_installed_folder_becomes_clean_clone(setup, released):
    """
    Папка из установщика становится клоном на своём коммите, файлы и .env не меняются, а
    новая версия приходит обновлением
    """
    server, archive, root = released
    commit(server, "new.txt", "новое\n")
    before = (root / "docker-compose.yaml").read_bytes()

    result = setup.run(CONNECT, root=root, archive=archive, remote=server)

    assert result.stdout.strip() == "True 0 1", result.stdout + result.stderr
    assert (root / "docker-compose.yaml").read_bytes() == before
    assert git(root, "status", "--porcelain") == ""
    assert not (root / "new.txt").exists()

    result = setup.run(GIT_MODULE + "Update-OctopusRepository -Root $root", root=root)

    assert result.stdout.strip() == git(server, "rev-parse", "--short", "HEAD")
    assert (root / "new.txt").exists()
    assert (root / ".env").read_text("utf-8") == "OCTOPUS_BLOCKS=diary\n"


def test_code_unknown_to_server_is_shown_as_changes(setup, released):
    """
    Код, которого нет на сервере, не теряется: отличия видны как изменения
    """
    server, archive, root = released
    (root / "docker-compose.yaml").write_bytes(b"name: octopus\r\n# mine\r\n")

    result = setup.run(
        GIT_MODULE + "$r = Connect-OctopusRepository -Root $root -Remote $remote\n"
        '"$($r.Known) $($r.Changes)"',
        root=root,
        remote=server,
    )

    assert result.stdout.strip() == "False 1", result.stdout + result.stderr
    assert b"# mine" in (root / "docker-compose.yaml").read_bytes()


def test_failed_connection_leaves_plain_installation(setup, released, tmp_path):
    """
    Сервер недоступен: недоделанного .git не остаётся, и установку можно обновлять как раньше
    """
    _, archive, root = released

    result = setup.run(CONNECT, root=root, archive=archive, remote=tmp_path / "нет такого")

    assert "Не удалось получить код" in result.stdout, result.stdout + result.stderr
    assert not (root / ".git").exists()
    assert (root / "docker-compose.yaml").exists()


def test_update_keeps_own_commits_and_edits(setup, released):
    """
    Свои правки в тех же файлах останавливают обновление и остаются на месте
    """
    server, archive, root = released
    setup.run(CONNECT, root=root, archive=archive, remote=server)
    commit(server, "docker-compose.yaml", "name: octopus\n# server\n")
    (root / "docker-compose.yaml").write_bytes(b"name: octopus\r\n# mine\r\n")

    result = setup.run(GIT_MODULE + "Update-OctopusRepository -Root $root", root=root)

    assert "Код не изменён" in result.stdout, result.stdout + result.stderr
    assert b"# mine" in (root / "docker-compose.yaml").read_bytes()


@pytest.mark.parametrize(
    ("volumes", "expected"),
    [(["octopus_postgres_data"], "True"), (["other_postgres_data"], "False")],
)
def test_stand_data_is_detected_by_volume(setup, installed, volumes, expected):
    """
    Новый стенд отличается от стенда с данными по тому базы
    """
    setup.answers({"volume ls": volumes})

    result = setup.run("Test-OctopusHasData -Root $root", root=installed)

    assert result.stdout.strip() == expected, result.stdout + result.stderr


def test_setup_window_markup_matches_script():
    """
    Скрипты читаются PowerShell 5.1, а окно загружается со всеми элементами, к которым обращается
    """
    script = rf"""
        $ErrorActionPreference = 'Stop'
        [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
        foreach ($file in Get-ChildItem '{SCRIPTS}' -Include *.ps1, *.psm1 -Recurse) {{
            $errors = $null
            $parser = [System.Management.Automation.Language.Parser]
            [void]$parser::ParseFile($file.FullName, [ref]$null, [ref]$errors)
            foreach ($item in $errors) {{ "$($file.Name): $($item.Message)" }}
        }}
        Add-Type -AssemblyName PresentationFramework
        $reader = [System.Xml.XmlReader]::Create('{SCRIPTS / "setup-octopus.xaml"}')
        $window = [System.Windows.Markup.XamlReader]::Load($reader)
        $text = [System.IO.File]::ReadAllText('{SCRIPTS / "setup-octopus.ps1"}')
        [regex]::Matches($text, '\$ui\.(\w+)') | ForEach-Object {{ $_.Groups[1].Value }} |
            Select-Object -Unique | Where-Object {{ -not $window.FindName($_) }} |
            ForEach-Object {{ "нет элемента $_" }}
        'готово'
    """
    result = subprocess.run(
        ["powershell.exe", "-NoProfile", "-STA", "-Command", script],
        capture_output=True,
        encoding="utf-8",
        timeout=TIMEOUT_SECONDS,
        check=False,
    )

    assert result.stdout.split("\n")[0].strip() == "готово", result.stdout + result.stderr
