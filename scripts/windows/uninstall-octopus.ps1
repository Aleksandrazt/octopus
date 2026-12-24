<#
.SYNOPSIS
    Полностью удаляет «Осьминога»: контейнеры, все данные, образы, ярлыки и папку установки

.DESCRIPTION
    Данные стенда лежат в томах Docker и удаляются без возможности восстановления. Резервные
    копии и архивы экспорта из папки установки по умолчанию переносятся в соседнюю папку.
    Docker Desktop остаётся. Из клона репозитория удаляются только стенд и ярлыки.

.PARAMETER InstallDir
    Папка установки. По умолчанию та, из которой запущен скрипт.

.PARAMETER RemoveUserFiles
    Удалить и резервные копии с архивами.

.PARAMETER Yes
    Не спрашивать подтверждение.

.PARAMETER ForWindow
    Вывод в UTF-8 для окна установщика.
#>
[CmdletBinding()]
param(
    [string]$InstallDir,
    [switch]$RemoveUserFiles,
    [switch]$Yes,
    [switch]$ForWindow
)

$ErrorActionPreference = 'Stop'
if ($ForWindow) {
    [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
}
# OctopusSetup сам подключает остальные модули, поэтому идёт первым
Import-Module (Join-Path $PSScriptRoot 'OctopusSetup.psm1') -Force
Import-Module (Join-Path $PSScriptRoot 'OctopusBlocks.psm1') -Force

$ConfirmWord = 'удалить'

try {
    $root = if ($InstallDir) { $InstallDir } else { (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path }
    # Папку, которая служит чьим-то рабочим каталогом, Windows удалить не даст
    Set-Location -LiteralPath $env:SystemRoot
    [Environment]::CurrentDirectory = $env:SystemRoot
    $envFile = Join-Path $root '.env'
    if (-not (Test-OctopusClone -Path $root) -and (Get-DotEnvValue -Path $envFile -Name 'BACKUP_PASSPHRASE')) {
        Write-Host "Внимание: пароль резервных копий (BACKUP_PASSPHRASE) лежит в $envFile и удалится вместе с папкой. Без него копии не открыть, где бы они ни хранились: сначала сохрани его." -ForegroundColor Yellow
    }
    if (-not $Yes) {
        Write-Host "Будут удалены «Осьминог» из $root и все его данные. Вернуть их можно только из копии или архива."
        if ((Read-Host "Напиши «$ConfirmWord», чтобы продолжить").Trim().ToLowerInvariant() -ne $ConfirmWord) {
            Write-Host 'Удаление отменено'
            exit 0
        }
    }
    $saved = Uninstall-Octopus -Root $root -KeepUserFiles:(-not $RemoveUserFiles)
    Write-Host '== Готово'
    if ($saved) {
        Write-Host "Копии и архивы сохранены в $saved"
    }
    Write-Host '«Осьминог» удалён'
}
catch {
    Write-Host "Ошибка: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}
