<#
.SYNOPSIS
    Перенос данных «Осьминога»: выгрузка блоков в архив и импорт архива без дублей

.DESCRIPTION
    Обёртка над разовым запуском контейнера exporter (docs/export.md). То же самое
    делается в разделе «Перенос данных» Web UI. Пароль архива берётся
    из переменной EXPORT_PASSPHRASE этого окна или .env, а если его нет — контейнер
    спросит его сам. В файлы скрипт пароль не пишет.

    Импорт добавляет недостающее, поэтому архив можно загружать повторно. Что делать с
    записями, которые на стенде уже есть, но отличаются, решает -OnConflict. Добавленные ключи Credentials
    сервис подхватывает сам, перезапуск не нужен.

.PARAMETER Export
    Выгрузить блоки в новый архив в EXPORT_DIR (по умолчанию .\exports).

.PARAMETER Import
    Импортировать архив: имя файла в EXPORT_DIR, latest или путь к файлу в любом месте.

.PARAMETER Inspect
    Проверить архив и показать его опись, ничего не меняя.

.PARAMETER List
    Перечислить архивы в EXPORT_DIR.

.PARAMETER Blocks
    Блоки данных через запятую: credentials, development, workflow, diary, tracker,
    publications, planner, wishlist, notes, museum, moodboards, care, roadmap, achievements.
    По умолчанию все установленные (выгрузка) или все из архива (импорт).

.PARAMETER DryRun
    При импорте посчитать, что добавится, и ничего не менять.

.PARAMETER OnConflict
    Запись есть и на стенде, и в архиве, но отличается: keep — оставить стенд (по умолчанию),
    newer — взять более новую, archive — взять из архива.

.PARAMETER AllowPartial
    Импортировать блок, даже если в сборке стенда нет части его таблиц или колонок.
#>
[CmdletBinding(DefaultParameterSetName = 'List')]
param(
    [Parameter(ParameterSetName = 'Export', Mandatory)][switch]$Export,
    [Parameter(ParameterSetName = 'Import', Mandatory)][string]$Import,
    [Parameter(ParameterSetName = 'Inspect', Mandatory)][string]$Inspect,
    [Parameter(ParameterSetName = 'List')][switch]$List,
    [Parameter(ParameterSetName = 'Export')]
    [Parameter(ParameterSetName = 'Import')]
    [string[]]$Blocks = @(),
    [Parameter(ParameterSetName = 'Import')][switch]$DryRun,
    [Parameter(ParameterSetName = 'Import')][switch]$AllowPartial,
    [Parameter(ParameterSetName = 'Import')][ValidateSet('keep', 'newer', 'archive')][string]$OnConflict = 'keep'
)

$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'OctopusBlocks.psm1') -Force

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
function Get-BlockArguments {
    <#
    .SYNOPSIS
        Ключ --blocks для контейнера, если блоки выбраны
    #>
    $names = @($Blocks | ForEach-Object { $_ -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_ })
    if ($names.Count -eq 0) {
        return @()
    }
    return @('--blocks', ($names -join ','))
}

switch ($PSCmdlet.ParameterSetName) {
    'Export' {
        Invoke-OctopusExporter -RepoRoot $RepoRoot -Arguments (@('export') + (Get-BlockArguments))
        Write-Host "Архив лежит в $(Get-OctopusExportDir -RepoRoot $RepoRoot). Пароль архива храни отдельно от файла."
    }
    'Import' {
        $name = Resolve-OctopusArchiveName -RepoRoot $RepoRoot -Name $Import
        $arguments = @('import', $name) + (Get-BlockArguments) + @('--on-conflict', $OnConflict)
        if ($DryRun) { $arguments += '--dry-run' }
        if ($AllowPartial) { $arguments += '--allow-partial' }
        Invoke-OctopusExporter -RepoRoot $RepoRoot -Arguments $arguments
    }
    'Inspect' {
        Invoke-OctopusExporter -RepoRoot $RepoRoot -Arguments @('inspect', (Resolve-OctopusArchiveName -RepoRoot $RepoRoot -Name $Inspect))
    }
    default {
        Invoke-OctopusExporter -RepoRoot $RepoRoot -Arguments @('list')
    }
}
