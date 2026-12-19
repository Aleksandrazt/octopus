<#
.SYNOPSIS
    Блоки «Осьминога» и настройки .env для скриптов запуска, переноса данных и установки

.DESCRIPTION
    Каталог блоков лежит в blocks.json рядом с модулем: какие контейнеры Compose входят
    в блок, какие блоки данных экспортера ему соответствуют и без каких блоков он не
    работает. Выбранные блоки хранятся в .env в переменной OCTOPUS_BLOCKS через запятую;
    пустое значение означает все блоки.
#>

$ErrorActionPreference = 'Stop'

$script:CatalogPath = Join-Path $PSScriptRoot 'blocks.json'
$script:ArchiveSuffix = '.cexp'
$script:BlocksVariable = 'OCTOPUS_BLOCKS'
$script:BlocksEnvFile = '.env.blocks'

function Get-OctopusBlockCatalog {
    <#
    .SYNOPSIS
        Читает каталог блоков из blocks.json
    #>
    $raw = [System.IO.File]::ReadAllText($script:CatalogPath, [System.Text.Encoding]::UTF8)
    return $raw | ConvertFrom-Json
}

function Get-OctopusBlockNames {
    <#
    .SYNOPSIS
        Имена всех блоков каталога в порядке файла
    #>
    param([Parameter(Mandatory)]$Catalog)
    return @($Catalog.blocks.PSObject.Properties | ForEach-Object { $_.Name })
}

function Resolve-OctopusBlocks {
    <#
    .SYNOPSIS
        Проверяет имена блоков и добавляет блоки, без которых выбранные не работают

    .DESCRIPTION
        Пустой выбор означает все блоки. Неизвестное имя останавливает работу, чтобы
        опечатка не превратилась в молча неустановленный раздел.
    #>
    param(
        [Parameter(Mandatory)]$Catalog,
        [string[]]$Names = @()
    )
    $all = Get-OctopusBlockNames -Catalog $Catalog
    $requested = @($Names | ForEach-Object { $_ -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_ })
    if ($requested.Count -eq 0) {
        return $all
    }
    $unknown = @($requested | Where-Object { $all -notcontains $_ })
    if ($unknown.Count -gt 0) {
        throw ('Неизвестные блоки: {0}. Доступны: {1}' -f ($unknown -join ', '), ($all -join ', '))
    }
    $selected = New-Object System.Collections.Generic.HashSet[string]
    $queue = New-Object System.Collections.Generic.Queue[string]
    $requested | ForEach-Object { $queue.Enqueue($_) }
    while ($queue.Count -gt 0) {
        $name = $queue.Dequeue()
        if ($selected.Add($name)) {
            @($Catalog.blocks.$name.requires) | Where-Object { $_ } | ForEach-Object { $queue.Enqueue($_) }
        }
    }
    return @($all | Where-Object { $selected.Contains($_) })
}

function Get-OctopusComposeServices {
    <#
    .SYNOPSIS
        Контейнеры Compose ядра и выбранных блоков
    #>
    param(
        [Parameter(Mandatory)]$Catalog,
        [Parameter(Mandatory)][string[]]$Blocks
    )
    $services = @($Catalog.core.services) + @($Blocks | ForEach-Object { @($Catalog.blocks.$_.services) })
    return @($services | Select-Object -Unique)
}

function Get-OctopusUnselectedServices {
    <#
    .SYNOPSIS
        Контейнеры Compose блоков, которые не выбраны: стенд их останавливает

    .DESCRIPTION
        Контейнер, который входит и в выбранный блок или ядро, в список не попадает.
    #>
    param(
        [Parameter(Mandatory)]$Catalog,
        [Parameter(Mandatory)][string[]]$Blocks
    )
    $selected = Get-OctopusComposeServices -Catalog $Catalog -Blocks $Blocks
    $all = Get-OctopusComposeServices -Catalog $Catalog -Blocks (Get-OctopusBlockNames -Catalog $Catalog)
    return @($all | Where-Object { $selected -notcontains $_ })
}

function Get-OctopusServiceAddressVariable {
    <#
    .SYNOPSIS
        Переменная с адресом сервиса Compose: task-manager -> TASK_MANAGER_URL
    #>
    param([Parameter(Mandatory)][string]$Service)
    return '{0}_URL' -f $Service.Replace('-', '_').ToUpperInvariant()
}

function Write-OctopusBlockAddresses {
    <#
    .SYNOPSIS
        Пишет .env.blocks с пустыми адресами сервисов блоков, которые не выбраны

    .DESCRIPTION
        Compose подключает файл к сервисам после их .env.example и до их .env, поэтому
        сервис не видит адреса неустановленного раздела и выключает связь с ним, а
        адрес, заданный в .env сервиса, по-прежнему важнее. При выборе всех блоков файл
        пустой: адреса берутся из .env.example.
    #>
    param(
        [Parameter(Mandatory)][string]$RepoRoot,
        [Parameter(Mandatory)]$Catalog,
        [Parameter(Mandatory)][string[]]$Blocks
    )
    $absent = @(Get-OctopusBlockNames -Catalog $Catalog | Where-Object { $Blocks -notcontains $_ })
    $lines = @($absent | ForEach-Object { @($Catalog.blocks.$_.services) } |
        ForEach-Object { '{0}=' -f (Get-OctopusServiceAddressVariable -Service $_) } |
        Select-Object -Unique)
    $utf8 = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllLines((Join-Path $RepoRoot $script:BlocksEnvFile), [string[]]$lines, $utf8)
}

function Get-OctopusDataBlocks {
    <#
    .SYNOPSIS
        Блоки данных экспортера, соответствующие выбранным блокам
    #>
    param(
        [Parameter(Mandatory)]$Catalog,
        [Parameter(Mandatory)][string[]]$Blocks
    )
    return @($Blocks | ForEach-Object { @($Catalog.blocks.$_.data) } | Where-Object { $_ } | Select-Object -Unique)
}

function Get-DotEnvValue {
    <#
    .SYNOPSIS
        Значение переменной из файла .env или пустая строка
    #>
    param(
        [Parameter(Mandatory)][string]$Path,
        [Parameter(Mandatory)][string]$Name
    )
    if (-not (Test-Path -LiteralPath $Path)) {
        return ''
    }
    $pattern = '^\s*{0}\s*=(.*)$' -f [regex]::Escape($Name)
    foreach ($line in [System.IO.File]::ReadAllLines($Path, [System.Text.Encoding]::UTF8)) {
        if ($line -match $pattern) {
            return $Matches[1].Trim().Trim('"').Trim("'")
        }
    }
    return ''
}

function Set-DotEnvValue {
    <#
    .SYNOPSIS
        Задаёт переменную в .env: заменяет строку с ней или дописывает в конец

    .DESCRIPTION
        Закомментированная строка «# NAME=» из шаблона заменяется на рабочую, чтобы
        переменная осталась рядом со своим описанием. Файл пишется в UTF-8 без BOM:
        так его читает Docker Compose.
    #>
    param(
        [Parameter(Mandatory)][string]$Path,
        [Parameter(Mandatory)][string]$Name,
        [Parameter(Mandatory)][AllowEmptyString()][string]$Value
    )
    $lines = @()
    if (Test-Path -LiteralPath $Path) {
        $lines = @([System.IO.File]::ReadAllLines($Path, [System.Text.Encoding]::UTF8))
    }
    $entry = '{0}={1}' -f $Name, $Value
    $active = '^\s*{0}\s*=' -f [regex]::Escape($Name)
    $commented = '^\s*#\s*{0}\s*=' -f [regex]::Escape($Name)
    $index = -1
    for ($i = 0; $i -lt $lines.Count; $i++) {
        if ($lines[$i] -match $active) { $index = $i; break }
    }
    if ($index -lt 0) {
        for ($i = 0; $i -lt $lines.Count; $i++) {
            if ($lines[$i] -match $commented) { $index = $i; break }
        }
    }
    if ($index -ge 0) {
        $lines[$index] = $entry
    }
    else {
        $lines += $entry
    }
    $utf8 = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllLines($Path, [string[]]$lines, $utf8)
}

function Get-OctopusSelectedBlocks {
    <#
    .SYNOPSIS
        Блоки стенда из OCTOPUS_BLOCKS в .env с добавленными зависимостями
    #>
    param(
        [Parameter(Mandatory)][string]$RepoRoot,
        [Parameter(Mandatory)]$Catalog
    )
    $value = Get-DotEnvValue -Path (Join-Path $RepoRoot '.env') -Name $script:BlocksVariable
    return Resolve-OctopusBlocks -Catalog $Catalog -Names @($value)
}

function Set-OctopusSelectedBlocks {
    <#
    .SYNOPSIS
        Записывает выбранные блоки в OCTOPUS_BLOCKS в .env
    #>
    param(
        [Parameter(Mandatory)][string]$RepoRoot,
        [Parameter(Mandatory)][string[]]$Blocks
    )
    Set-DotEnvValue -Path (Join-Path $RepoRoot '.env') -Name $script:BlocksVariable -Value ($Blocks -join ',')
}

function Invoke-OctopusDocker {
    <#
    .SYNOPSIS
        Запускает docker с аргументами в каталоге стенда и останавливает работу при ошибке

    .DESCRIPTION
        Вывод идёт прямо в консоль, поэтому вопросы контейнера (например, пароль архива)
        задаются в том же окне.
    #>
    param(
        [Parameter(Mandatory)][string]$RepoRoot,
        [Parameter(Mandatory)][string[]]$Arguments
    )
    Push-Location -LiteralPath $RepoRoot
    try {
        & docker @Arguments
        if ($LASTEXITCODE -ne 0) {
            throw ('docker {0} завершился с кодом {1}' -f ($Arguments -join ' '), $LASTEXITCODE)
        }
    }
    finally {
        Pop-Location
    }
}

function Get-OctopusExportDir {
    <#
    .SYNOPSIS
        Каталог архивов и установщиков на хосте: EXPORT_DIR из .env или .\exports
    #>
    param([Parameter(Mandatory)][string]$RepoRoot)
    $configured = Get-DotEnvValue -Path (Join-Path $RepoRoot '.env') -Name 'EXPORT_DIR'
    $path = if ($configured) { $configured } else { '.\exports' }
    if (-not [System.IO.Path]::IsPathRooted($path)) {
        $path = Join-Path $RepoRoot $path
    }
    New-Item -ItemType Directory -Force -Path $path | Out-Null
    return (Resolve-Path -LiteralPath $path).Path
}

function Resolve-OctopusArchiveName {
    <#
    .SYNOPSIS
        Имя архива для контейнера exporter; файл вне EXPORT_DIR сначала копируется туда

    .DESCRIPTION
        Контейнер видит только EXPORT_DIR, поэтому архив с флешки или из загрузок
        копируется в него под своим именем. Чужой файл с тем же именем не перезаписывается.
    #>
    param(
        [Parameter(Mandatory)][string]$RepoRoot,
        [Parameter(Mandatory)][string]$Name
    )
    if ($Name -eq 'latest' -or -not (Test-Path -LiteralPath $Name -PathType Leaf)) {
        return $Name
    }
    $source = (Resolve-Path -LiteralPath $Name).Path
    if (-not $source.EndsWith($script:ArchiveSuffix, [System.StringComparison]::OrdinalIgnoreCase)) {
        throw "Архив экспорта должен иметь расширение $($script:ArchiveSuffix)"
    }
    $exportDir = Get-OctopusExportDir -RepoRoot $RepoRoot
    $target = Join-Path $exportDir (Split-Path -Leaf $source)
    if ($source -ne $target) {
        if (Test-Path -LiteralPath $target) {
            $same = (Get-FileHash -LiteralPath $source).Hash -eq (Get-FileHash -LiteralPath $target).Hash
            if (-not $same) {
                throw "В $exportDir уже есть другой файл $(Split-Path -Leaf $target)"
            }
        }
        else {
            Copy-Item -LiteralPath $source -Destination $target
        }
    }
    return (Split-Path -Leaf $target)
}

function Invoke-OctopusExporter {
    <#
    .SYNOPSIS
        Разово запускает контейнер exporter с командой и аргументами

    .PARAMETER NoDeps
        Не поднимать базу: сборке установщика она не нужна.
    #>
    param(
        [Parameter(Mandatory)][string]$RepoRoot,
        [Parameter(Mandatory)][string[]]$Arguments,
        [switch]$NoDeps
    )
    $run = @('compose', 'run', '--rm', '--build')
    if ($NoDeps) { $run += '--no-deps' }
    # Пароль архива из окна или .env попадает только в этот разовый контейнер, а не в
    # постоянно работающий сервис exporter. В файлы он не пишется
    $passphrase = if ($env:EXPORT_PASSPHRASE) { $env:EXPORT_PASSPHRASE } else {
        Get-DotEnvValue -Path (Join-Path $RepoRoot '.env') -Name 'EXPORT_PASSPHRASE'
    }
    $previous = $env:EXPORT_PASSPHRASE
    if ($passphrase) {
        $env:EXPORT_PASSPHRASE = $passphrase
        $run += @('-e', 'EXPORT_PASSPHRASE')
    }
    try {
        Invoke-OctopusDocker -RepoRoot $RepoRoot -Arguments ($run + @('exporter') + $Arguments)
    }
    finally {
        $env:EXPORT_PASSPHRASE = $previous
    }
}

Export-ModuleMember -Function Get-OctopusBlockCatalog, Get-OctopusBlockNames, Resolve-OctopusBlocks,
    Get-OctopusComposeServices, Get-OctopusUnselectedServices, Write-OctopusBlockAddresses, Get-OctopusDataBlocks, Get-DotEnvValue, Set-DotEnvValue,
    Get-OctopusSelectedBlocks, Set-OctopusSelectedBlocks, Invoke-OctopusDocker,
    Get-OctopusExportDir, Resolve-OctopusArchiveName, Invoke-OctopusExporter
