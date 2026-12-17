<#
.SYNOPSIS
    Создаёт ярлык быстрого запуска «Осьминога» и автозапуск стенда при входе в Windows

.DESCRIPTION
    Ярлык на рабочем столе пересобирает образы, поднимает стенд и открывает Web UI.
    Ярлык в папке «Автозагрузка» при входе в систему скрыто запускает Docker Desktop
    и поднимает стенд без пересборки: отсутствующие образы Compose соберёт сам.
    Права администратора не нужны. Повторный запуск перезаписывает ярлыки.

.PARAMETER NoAutostart
    Создать только ярлык на рабочем столе, без автозапуска.

.PARAMETER Uninstall
    Удалить оба ярлыка.
#>
[CmdletBinding()]
param(
    [switch]$NoAutostart,
    [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'

$StartScript = Join-Path $PSScriptRoot 'start-octopus.ps1'
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$PowerShellExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$WindowNormal = 1
$WindowMinimized = 7

$Shortcuts = @{
    Desktop   = @{
        Path        = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Осьминог.lnk'
        HostArgs    = ''
        Arguments   = '-Build -OpenBrowser'
        WindowStyle = $WindowNormal
        Description = 'Собрать и запустить стенд «Осьминог», открыть Web UI'
    }
    Autostart = @{
        Path        = Join-Path ([Environment]::GetFolderPath('Startup')) 'Осьминог (фоновый запуск).lnk'
        HostArgs    = '-WindowStyle Hidden'
        Arguments   = '-Background'
        WindowStyle = $WindowMinimized
        Description = 'Фоновый запуск стенда «Осьминог» при входе в Windows'
    }
}

function New-OctopusShortcut {
    <#
    .SYNOPSIS
        Создаёт ярлык, который запускает start-octopus.ps1 с нужными ключами
    #>
    param([Parameter(Mandatory)][hashtable]$Spec)
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut($Spec.Path)
    $shortcut.TargetPath = $PowerShellExe
    $arguments = '-NoProfile', '-ExecutionPolicy Bypass', $Spec.HostArgs, "-File `"$StartScript`"", $Spec.Arguments
    $shortcut.Arguments = ($arguments | Where-Object { $_ }) -join ' '
    $shortcut.WorkingDirectory = $RepoRoot
    $shortcut.WindowStyle = $Spec.WindowStyle
    $shortcut.Description = $Spec.Description
    $shortcut.IconLocation = "$PowerShellExe,0"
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

if ($Uninstall) {
    $Shortcuts.Values | ForEach-Object { Remove-OctopusShortcut -Spec $_ }
    return
}

New-OctopusShortcut -Spec $Shortcuts.Desktop
if ($NoAutostart) {
    Remove-OctopusShortcut -Spec $Shortcuts.Autostart
}
else {
    New-OctopusShortcut -Spec $Shortcuts.Autostart
}
