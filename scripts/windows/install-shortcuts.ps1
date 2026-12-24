<#
.SYNOPSIS
    Создаёт ярлыки «Осьминога» на рабочем столе и в меню «Пуск» и автозапуск стенда

.DESCRIPTION
    Ярлыки на рабочем столе и в меню «Пуск» пересобирают образы, поднимают стенд и
    открывают Web UI. Ещё один ярлык в меню «Пуск» открывает окно удаления.
    Ярлык в папке «Автозагрузка» при входе в систему скрыто запускает Docker Desktop
    и поднимает стенд без пересборки: отсутствующие образы Compose соберёт сам.
    Права администратора не нужны. Повторный запуск перезаписывает ярлыки.

.PARAMETER NoDesktop
    Без ярлыка на рабочем столе.

.PARAMETER NoStartMenu
    Без ярлыков в меню «Пуск».

.PARAMETER NoAutostart
    Без автозапуска.

.PARAMETER Uninstall
    Удалить все ярлыки.
#>
[CmdletBinding()]
param(
    [switch]$NoDesktop,
    [switch]$NoStartMenu,
    [switch]$NoAutostart,
    [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'

$StartScript = Join-Path $PSScriptRoot 'start-octopus.ps1'
$SetupScript = Join-Path $PSScriptRoot 'setup-octopus.ps1'
$IconFile = Join-Path $PSScriptRoot 'octopus.ico'
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$PowerShellExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$StartMenuDir = [Environment]::GetFolderPath('Programs')
$WindowNormal = 1
$WindowMinimized = 7

$Launch = @{
    Script      = $StartScript
    HostArgs    = ''
    Arguments   = '-Build -OpenBrowser'
    WorkingDir  = $RepoRoot
    WindowStyle = $WindowNormal
    Description = 'Собрать и запустить стенд «Осьминог», открыть Web UI'
}
$Shortcuts = [ordered]@{
    Desktop   = @{
        Enabled = -not $NoDesktop
        Items   = @($Launch + @{ Path = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Осьминог.lnk' })
    }
    StartMenu = @{
        Enabled = -not $NoStartMenu
        Items   = @(
            ($Launch + @{ Path = Join-Path $StartMenuDir 'Осьминог.lnk' }),
            @{
                Path        = Join-Path $StartMenuDir 'Удалить Осьминога.lnk'
                Script      = $SetupScript
                HostArgs    = '-STA -WindowStyle Hidden'
                Arguments   = '-Uninstall'
                # Рабочий каталог вне установки: иначе Windows не даст удалить папку
                WorkingDir  = $env:SystemRoot
                WindowStyle = $WindowMinimized
                Description = 'Удалить «Осьминога» и все его данные'
            }
        )
    }
    Autostart = @{
        Enabled = -not $NoAutostart
        Items   = @(
            @{
                Path        = Join-Path ([Environment]::GetFolderPath('Startup')) 'Осьминог (фоновый запуск).lnk'
                Script      = $StartScript
                HostArgs    = '-WindowStyle Hidden'
                Arguments   = '-Background'
                WorkingDir  = $RepoRoot
                WindowStyle = $WindowMinimized
                Description = 'Фоновый запуск стенда «Осьминог» при входе в Windows'
            }
        )
    }
}

function New-OctopusShortcut {
    <#
    .SYNOPSIS
        Создаёт ярлык, который запускает скрипт с нужными ключами
    #>
    param([Parameter(Mandatory)][hashtable]$Spec)
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut($Spec.Path)
    $shortcut.TargetPath = $PowerShellExe
    $arguments = '-NoProfile', '-ExecutionPolicy Bypass', $Spec.HostArgs, "-File `"$($Spec.Script)`"", $Spec.Arguments
    $shortcut.Arguments = ($arguments | Where-Object { $_ }) -join ' '
    $shortcut.WorkingDirectory = $Spec.WorkingDir
    $shortcut.WindowStyle = $Spec.WindowStyle
    $shortcut.Description = $Spec.Description
    $shortcut.IconLocation = "$IconFile,0"
    $shortcut.Save()
    Write-Host "Создан ярлык: $($Spec.Path)"
}

function Remove-OctopusShortcut {
    <#
    .SYNOPSIS
        Удаляет ярлык, если он существует
    #>
    param([Parameter(Mandatory)][hashtable]$Spec)
    if (Test-Path -LiteralPath $Spec.Path) {
        Remove-Item -LiteralPath $Spec.Path
        Write-Host "Удалён ярлык: $($Spec.Path)"
    }
}

foreach ($group in $Shortcuts.Values) {
    foreach ($spec in $group.Items) {
        if ($group.Enabled -and -not $Uninstall) {
            New-OctopusShortcut -Spec $spec
        }
        else {
            Remove-OctopusShortcut -Spec $spec
        }
    }
}
