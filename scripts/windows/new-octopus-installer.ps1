<#
.SYNOPSIS
    Собирает установщик «Осьминога» для переноса на другой компьютер с Windows

.DESCRIPTION
    Установщик собирает контейнер exporter, как и кнопка в разделе «Перенос данных»
    Web UI, поэтому состав у них один (docs/export.md). Получается один zip в EXPORT_DIR
    (по умолчанию .\exports):
      app.zip                 закоммиченный код (git archive HEAD), без .env, секретов,
                              копий и всего, что указано в .gitignore
      data\*.cexp             необязательно: зашифрованный архив данных экспортера
      install-octopus.ps1,
      uninstall-octopus.ps1,
      setup-octopus.*,
      Octopus*.psm1,
      blocks.json             установщик с окном и каталог блоков той же версии, что и код
      install.cmd             открывает окно установки, а с ключами ставит в консоли
      checksums.sha256        SHA-256 всех файлов; установщик сверяет их перед установкой

    Пароль архива данных в установщик не попадает: его вводят при установке.

.PARAMETER OutputDir
    Куда ещё скопировать готовый zip, например на флешку.

.PARAMETER IncludeData
    Выгрузить данные стенда экспортером и положить архив в установщик.

.PARAMETER DataArchive
    Положить в установщик готовый архив экспорта (имя в EXPORT_DIR, latest или путь).

.PARAMETER Blocks
    Блоки данных для выгрузки через запятую; по умолчанию все установленные.

.PARAMETER AllowDirty
    Собрать установщик, даже если в рабочей копии есть незакоммиченные изменения:
    они в установщик не попадут.
#>
[CmdletBinding()]
param(
    [string]$OutputDir,
    [switch]$IncludeData,
    [string]$DataArchive,
    [string[]]$Blocks = @(),
    [switch]$AllowDirty
)

$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'OctopusBlocks.psm1') -Force

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$DataScript = Join-Path $PSScriptRoot 'data-octopus.ps1'
$InstallerPattern = 'octopus-installer-*.zip'

function Get-DataArchiveName {
    <#
    .SYNOPSIS
        Архив данных для установщика: новая выгрузка или готовый файл; без данных — пусто
    #>
    if ($DataArchive) {
        return Resolve-OctopusArchiveName -RepoRoot $RepoRoot -Name $DataArchive
    }
    if (-not $IncludeData) {
        return $null
    }
    $dataArgs = @{ Export = $true }
    if ($Blocks.Count -gt 0) { $dataArgs.Blocks = $Blocks }
    & $DataScript @dataArgs
    return 'latest'
}

function Get-NewestInstaller {
    <#
    .SYNOPSIS
        Самый новый установщик в EXPORT_DIR
    #>
    $dir = Get-OctopusExportDir -RepoRoot $RepoRoot
    $newest = Get-ChildItem -LiteralPath $dir -Filter $InstallerPattern -File |
        Sort-Object LastWriteTime | Select-Object -Last 1
    if (-not $newest) {
        throw "В $dir нет собранного установщика"
    }
    return $newest.FullName
}

$arguments = @('installer')
$data = Get-DataArchiveName
if ($data) { $arguments += @('--archive', $data) }
if ($AllowDirty) { $arguments += '--allow-dirty' }
Invoke-OctopusExporter -RepoRoot $RepoRoot -Arguments $arguments -NoDeps

$package = Get-NewestInstaller
if ($OutputDir) {
    New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null
    Copy-Item -LiteralPath $package -Destination $OutputDir
    $package = Join-Path (Resolve-Path -LiteralPath $OutputDir).Path (Split-Path -Leaf $package)
}
Write-Host "Установщик: $package"
Write-Host 'Перенеси zip на другой компьютер, распакуй и запусти install.cmd.'
if ($data) {
    Write-Host 'Данные зашифрованы паролем архива: передай его отдельно от файла.'
}
