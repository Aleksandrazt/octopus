<#
.SYNOPSIS
    Устанавливает «Осьминог» на компьютер с Windows и доводит стенд до рабочего состояния

.DESCRIPTION
    Запускается из папки установщика (new-octopus-installer.ps1) или из клона
    репозитория. По шагам:
      1. Сверяет SHA-256 файлов установщика с checksums.sha256, чтобы заметить
         повреждение при переносе.
      2. Проверяет Docker Desktop и, с согласия, ставит его через winget.
      3. Распаковывает код в папку установки. Если там уже стоит «Осьминог», обновляет
         код, а .env, данные, копии и архивы остаются. С ключом -Git связывает папку с
         репозиторием на GitHub, а уже связанную обновляет через git.
      4. Спрашивает, какие блоки ставить (или берёт их из -Blocks), и записывает выбор в
         .env (OCTOPUS_BLOCKS). Блоки, без которых выбранные не работают, добавляются сами.
      5. Собирает и запускает стенд. Пароли и ключи создаёт secrets-init при первом запуске.
      6. Импортирует данные из архива экспорта без дублей, если он есть. На новом стенде
         берутся записи архива, а на стенде с данными — более новая версия каждой записи.
      7. Создаёт ярлыки на рабочем столе и в меню «Пуск» и автозапуск.

    То же самое в окне делает setup-octopus.ps1: он собирает ответы и запускает этот скрипт.
    Если «Осьминог» уже стоит в другой папке, установка не начинается: у двух копий были бы
    общие данные в Docker.

    Права администратора нужны только для установки Docker Desktop.

.PARAMETER InstallDir
    Папка установки. По умолчанию %USERPROFILE%\octopus; при запуске из клона
    репозитория — сам клон.

.PARAMETER Blocks
    Блоки через запятую, например diary,tracker,planner. Без ключа установщик спросит.

.PARAMETER DataArchive
    Архив экспорта для импорта. По умолчанию — архив из папки data установщика.

.PARAMETER SkipData
    Не импортировать данные, даже если архив есть.

.PARAMETER CodeRoot
    Папка с кодом для блока «Разработка» (CODE_ROOT_1).

.PARAMETER Git
    Связать папку с git, чтобы дальше обновляться через него. Файлы при этом не меняются.
    Если папка уже связана, код обновляется из git.

.PARAMETER GitRemote
    Адрес репозитория. По умолчанию — основной репозиторий «Осьминога» на GitHub.

.PARAMETER NoShortcuts
    Не создавать ярлыки.

.PARAMETER NoDesktop
    Без ярлыка на рабочем столе.

.PARAMETER NoStartMenu
    Без ярлыков в меню «Пуск».

.PARAMETER NoAutostart
    Без автозапуска.

.PARAMETER InstallDocker
    Ставить Docker Desktop через winget без вопроса. Ключ означает и согласие с условиями
    winget и лицензией Docker Desktop.

.PARAMETER Yes
    Не задавать вопросов: нужны -Blocks, а для импорта — EXPORT_PASSPHRASE в окружении.

.PARAMETER ForWindow
    Вывод в UTF-8 для окна установщика.

.NOTES
    Код завершения 3010 — установлен Docker Desktop, нужна перезагрузка и повторный запуск.
#>
[CmdletBinding()]
param(
    [string]$InstallDir,
    [string[]]$Blocks = @(),
    [string]$DataArchive,
    [switch]$SkipData,
    [string]$CodeRoot,
    [switch]$Git,
    [string]$GitRemote,
    [switch]$NoShortcuts,
    [switch]$NoDesktop,
    [switch]$NoStartMenu,
    [switch]$NoAutostart,
    [switch]$InstallDocker,
    [switch]$Yes,
    [switch]$ForWindow
)

$ErrorActionPreference = 'Stop'
trap {
    # Окну нужна одна понятная строка, а не дамп ошибки PowerShell
    if (-not $ForWindow) { break }
    Write-Host "Ошибка: $($_.Exception.Message)"
    exit 1
}
if ($ForWindow) {
    [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
}
# OctopusSetup сам подключает OctopusBlocks, поэтому идёт первым
Import-Module (Join-Path $PSScriptRoot 'OctopusSetup.psm1') -Force
Import-Module (Join-Path $PSScriptRoot 'OctopusDocker.psm1') -Force
Import-Module (Join-Path $PSScriptRoot 'OctopusBlocks.psm1') -Force
Import-Module (Join-Path $PSScriptRoot 'OctopusGit.psm1') -Force

$ChecksumsFile = Join-Path $PSScriptRoot 'checksums.sha256'
$AppArchive = Join-Path $PSScriptRoot 'app.zip'
$RepoCandidate = Join-Path $PSScriptRoot '..\..'
$DefaultInstallDir = Join-Path $env:USERPROFILE 'octopus'
$ComposeFile = 'docker-compose.yaml'
$DockerPackageId = 'Docker.DockerDesktop'
$MinPowerShell = [version]'5.1'
$RebootRequiredCode = 3010

function Write-Step {
    <#
    .SYNOPSIS
        Заголовок очередного шага установки
    #>
    param([Parameter(Mandatory)][string]$Message)
    Write-Host ''
    Write-Host "== $Message" -ForegroundColor Cyan
}

function Confirm-Action {
    <#
    .SYNOPSIS
        Спрашивает «да/нет»; с ключом -Yes отвечает «да»
    #>
    param([Parameter(Mandatory)][string]$Question)
    if ($Yes) {
        return $true
    }
    $answer = Read-Host "$Question [д/н]"
    return $answer.Trim().ToLowerInvariant() -in @('д', 'да', 'y', 'yes')
}

function Assert-Environment {
    <#
    .SYNOPSIS
        Проверяет, что установщик запущен в Windows с подходящим PowerShell
    #>
    if ($env:OS -ne 'Windows_NT') {
        throw 'Установщик рассчитан на Windows'
    }
    if ($PSVersionTable.PSVersion -lt $MinPowerShell) {
        throw "Нужен PowerShell $MinPowerShell или новее"
    }
}

function Test-PackageIntegrity {
    <#
    .SYNOPSIS
        Сверяет SHA-256 файлов установщика; при запуске из репозитория проверять нечего

    .DESCRIPTION
        Проверка ловит повреждение при переносе. От умышленной подмены она не защищает:
        суммы лежат в той же папке, поэтому установщик нужно получать из своего источника.
    #>
    if (-not (Test-Path -LiteralPath $AppArchive)) {
        return
    }
    if (-not (Test-Path -LiteralPath $ChecksumsFile)) {
        throw 'Рядом с app.zip нет checksums.sha256: установщик неполный. Распакуй его заново целиком'
    }
    $bad = @()
    $listed = @()
    foreach ($line in [System.IO.File]::ReadAllLines($ChecksumsFile)) {
        if ($line -notmatch '^([0-9a-f]{64})  (.+)$') {
            continue
        }
        $expected, $relative = $Matches[1], $Matches[2]
        $listed += $relative
        if ($relative -match '(^|/)\.\.(/|$)' -or [System.IO.Path]::IsPathRooted($relative)) {
            throw "checksums.sha256 содержит недопустимый путь: $relative"
        }
        $path = Join-Path $PSScriptRoot ($relative.Replace('/', '\'))
        $actual = if (Test-Path -LiteralPath $path) { (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant() } else { 'нет файла' }
        if ($actual -ne $expected) {
            $bad += $relative
        }
    }
    $required = @('app.zip', 'install-octopus.ps1', 'uninstall-octopus.ps1', 'OctopusBlocks.psm1', 'OctopusDocker.psm1', 'OctopusSetup.psm1', 'OctopusGit.psm1', 'blocks.json')
    $bad += @($required | Where-Object { $listed -notcontains $_ })
    if ($bad.Count -gt 0) {
        throw "Файлы установщика повреждены при переносе или не перечислены в checksums.sha256: $($bad -join ', '). Скачай установщик заново"
    }
    Write-Host 'Файлы установщика целы'
}

function Install-DockerDesktop {
    <#
    .SYNOPSIS
        Ставит Docker Desktop через winget с согласия пользователя
    #>
    if (Test-OctopusDockerInstalled) {
        Write-Host 'Docker Desktop установлен'
        return
    }
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
        throw 'Docker Desktop не найден, а winget недоступен. Установи Docker Desktop с docker.com и запусти установщик снова'
    }
    if (-not ($InstallDocker -or (Confirm-Action 'Docker Desktop не найден. Установить его через winget? Понадобятся права администратора'))) {
        throw 'Без Docker Desktop стенд не запустить'
    }
    $wingetArgs = @('install', '--exact', '--id', $DockerPackageId)
    if ($InstallDocker) {
        $wingetArgs += '--accept-package-agreements', '--accept-source-agreements'
    }
    & winget @wingetArgs
    if ($LASTEXITCODE -ne 0) {
        throw "winget не установил Docker Desktop (код $LASTEXITCODE)"
    }
    Write-Host 'Docker Desktop установлен. Перезагрузи компьютер, запусти Docker Desktop, прими его условия и запусти установщик снова.' -ForegroundColor Yellow
    exit $RebootRequiredCode
}

function Resolve-InstallDir {
    <#
    .SYNOPSIS
        Папка установки: клон репозитория, указанная или папка по умолчанию
    #>
    if (-not (Test-Path -LiteralPath $AppArchive)) {
        $repo = (Resolve-Path -LiteralPath $RepoCandidate).Path
        if (-not (Test-Path -LiteralPath (Join-Path $repo $ComposeFile))) {
            throw 'Рядом с установщиком нет app.zip, и он запущен не из репозитория'
        }
        Write-Host "Установка из репозитория $repo"
        return $repo
    }
    $target = if ($InstallDir) { $InstallDir } else { $DefaultInstallDir }
    return Resolve-OctopusInstallTarget -Path $target
}

function Assert-SingleInstallation {
    <#
    .SYNOPSIS
        Не даёт поставить вторую копию: у обеих были бы одни и те же тома Docker
    #>
    param([Parameter(Mandatory)][string]$Target)
    $existing = Find-OctopusInstallation
    if ($existing -and $existing -ne $Target) {
        throw "«Осьминог» уже установлен в $existing. Обнови его там или сначала удали: uninstall-octopus.ps1 -InstallDir `"$existing`""
    }
}

function Expand-Application {
    <#
    .SYNOPSIS
        Распаковывает код в папку установки, не трогая .env и данные

    .DESCRIPTION
        Папку выбирает Resolve-OctopusInstallTarget: в занятую чужими файлами код не
        попадает. Файлы, удалённые из кода в новой версии, при обновлении
        остаются на месте: они не мешают работе.
    #>
    param([Parameter(Mandatory)][string]$Target)
    if (-not (Test-Path -LiteralPath $AppArchive)) {
        return
    }
    $existing = Test-OctopusFolder -Path $Target
    if ($existing -and (Test-OctopusClone -Path $Target)) {
        if ($Git) { return }
        throw "В $Target лежит клон репозитория. Обновляй его через git: сам или с ключом -Git"
    }
    if ($existing -and -not (Confirm-Action "В $Target уже установлен «Осьминог». Обновить код? .env и данные сохранятся")) {
        throw 'Установка отменена'
    }
    New-Item -ItemType Directory -Force -Path $Target | Out-Null
    Expand-Archive -LiteralPath $AppArchive -DestinationPath $Target -Force
    Save-OctopusCommit -Root $Target -Commit (Get-OctopusArchiveCommit -Path $AppArchive)
    Write-Host "Код распакован в $Target"
}

function Sync-Repository {
    <#
    .SYNOPSIS
        Связывает папку с git, а уже связанную обновляет

    .DESCRIPTION
        «Осьминог» работает и без git, поэтому сбой подключения не прерывает установку.
        Сбой обновления прерывает: иначе собралась бы старая версия вместо новой.
    #>
    param([Parameter(Mandatory)][string]$Target)
    if (Test-OctopusClone -Path $Target) {
        Write-Host "Код обновлён до $(Update-OctopusRepository -Root $Target)"
        return
    }
    $remote = if ($GitRemote) { @{ Remote = $GitRemote } } else { @{} }
    try {
        $linked = Connect-OctopusRepository -Root $Target @remote
    }
    catch {
        Write-Host "Внимание: папка не связана с git. $($_.Exception.Message)"
        return
    }
    Write-Host "Папка связана с git, коммит $($linked.Commit)"
    if ($linked.Behind -gt 0) {
        Write-Host "На сервере есть новее: коммитов $($linked.Behind). Получить их можно обновлением или git pull"
    }
    if (-not $linked.Known) {
        Write-Host 'Внимание: версии из установщика нет в main на GitHub, поэтому git покажет отличия как незакоммиченные изменения'
    }
}

function Read-BlockSelection {
    <#
    .SYNOPSIS
        Меню выбора блоков: номер переключает блок, Enter завершает выбор
    #>
    param(
        [Parameter(Mandatory)]$Catalog,
        [string[]]$Current = @()
    )
    $names = Get-OctopusBlockNames -Catalog $Catalog
    $chosen = New-Object System.Collections.Generic.HashSet[string]
    @(if ($Current.Count -gt 0) { $Current } else { $names }) | ForEach-Object { [void]$chosen.Add($_) }
    while ($true) {
        Write-Host ''
        Write-Host "Ядро ставится всегда: $($Catalog.core.title)"
        for ($i = 0; $i -lt $names.Count; $i++) {
            $name = $names[$i]
            $mark = if ($chosen.Contains($name)) { 'x' } else { ' ' }
            $requires = @($Catalog.blocks.$name.requires) | Where-Object { $_ }
            $suffix = if ($requires) { " (нужны: $($requires -join ', '))" } else { '' }
            Write-Host ('  {0,2}. [{1}] {2,-13} {3}{4}' -f ($i + 1), $mark, $name, $Catalog.blocks.$name.title, $suffix)
        }
        $answer = Read-Host 'Номера через пробел переключают блоки, «все» или «ничего» — выбор целиком, Enter — готово'
        $answer = $answer.Trim().ToLowerInvariant()
        if (-not $answer) {
            break
        }
        if ($answer -eq 'все') { $names | ForEach-Object { [void]$chosen.Add($_) }; continue }
        if ($answer -eq 'ничего') { $chosen.Clear(); continue }
        foreach ($token in $answer -split '[\s,]+') {
            $number = 0
            if ([int]::TryParse($token, [ref]$number) -and $number -ge 1 -and $number -le $names.Count) {
                $name = $names[$number - 1]
                if (-not $chosen.Remove($name)) { [void]$chosen.Add($name) }
            }
            else {
                Write-Host "Нет блока с номером $token" -ForegroundColor Yellow
            }
        }
    }
    return @($names | Where-Object { $chosen.Contains($_) })
}

function Select-Blocks {
    <#
    .SYNOPSIS
        Выбранные блоки с зависимостями: из -Blocks, меню или прошлой установки
    #>
    param(
        [Parameter(Mandatory)][string]$Root,
        [Parameter(Mandatory)]$Catalog
    )
    $requested = @($Blocks | ForEach-Object { $_ -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_ })
    if ($requested.Count -eq 0) {
        if ($Yes) {
            throw 'С ключом -Yes укажи блоки в -Blocks'
        }
        $previous = Get-DotEnvValue -Path (Join-Path $Root '.env') -Name 'OCTOPUS_BLOCKS'
        $current = if ($previous) { @($previous -split ',') } else { @() }
        $requested = Read-BlockSelection -Catalog $Catalog -Current $current
    }
    if ($requested.Count -eq 0) {
        throw 'Не выбран ни один блок'
    }
    $resolved = Resolve-OctopusBlocks -Catalog $Catalog -Names $requested
    $added = @($resolved | Where-Object { $requested -notcontains $_ })
    if ($added.Count -gt 0) {
        Write-Host "Добавлены нужные выбранным блокам: $($added -join ', ')"
    }
    return $resolved
}

function Initialize-Settings {
    <#
    .SYNOPSIS
        Создаёт .env из шаблона и записывает блоки и папку с кодом

    .DESCRIPTION
        Пароли в .env не пишутся: их создаёт secrets-init в томе Docker при первом запуске.
    #>
    param(
        [Parameter(Mandatory)][string]$Root,
        [Parameter(Mandatory)][string[]]$Selected
    )
    $envFile = Join-Path $Root '.env'
    if (-not (Test-Path -LiteralPath $envFile)) {
        Copy-Item -LiteralPath (Join-Path $Root '.env.example') -Destination $envFile
        Write-Host 'Создан .env из .env.example'
    }
    Set-OctopusSelectedBlocks -RepoRoot $Root -Blocks $Selected
    if ($Selected -contains 'development' -and -not (Get-DotEnvValue -Path $envFile -Name 'CODE_ROOT_1')) {
        $folder = $CodeRoot
        if (-not $folder -and -not $Yes) {
            $folder = Read-Host 'Папка с репозиториями для «Разработки» (Enter — пропустить)'
        }
        if ($folder) {
            if (-not (Test-Path -LiteralPath $folder -PathType Container)) {
                throw "Нет папки $folder"
            }
            Set-DotEnvValue -Path $envFile -Name 'CODE_ROOT_1' -Value (Resolve-Path -LiteralPath $folder).Path
        }
    }
}

function Find-DataArchive {
    <#
    .SYNOPSIS
        Архив данных: указанный или единственный в папке data установщика
    #>
    if ($SkipData) {
        return $null
    }
    if ($DataArchive) {
        return (Resolve-Path -LiteralPath $DataArchive).Path
    }
    $dataDir = Join-Path $PSScriptRoot 'data'
    if (-not (Test-Path -LiteralPath $dataDir)) {
        return $null
    }
    $archives = @(Get-ChildItem -LiteralPath $dataDir -Filter '*.cexp' -File | Sort-Object Name)
    if ($archives.Count -eq 0) {
        return $null
    }
    return $archives[-1].FullName
}

function Import-Data {
    <#
    .SYNOPSIS
        Импортирует данные выбранных блоков из архива без дублей
    #>
    param(
        [Parameter(Mandatory)][string]$Root,
        [Parameter(Mandatory)]$Catalog,
        [Parameter(Mandatory)][string[]]$Selected,
        [Parameter(Mandatory)][string]$Archive,
        [Parameter(Mandatory)][string]$OnConflict
    )
    if ($Yes -and -not $env:EXPORT_PASSPHRASE) {
        throw 'Для импорта без вопросов задай пароль архива в переменной EXPORT_PASSPHRASE этого окна'
    }
    $dataBlocks = Get-OctopusDataBlocks -Catalog $Catalog -Blocks $Selected
    if ($dataBlocks.Count -eq 0) {
        Write-Host 'У выбранных блоков нет данных для импорта'
        return
    }
    Write-Host "Импорт $(Split-Path -Leaf $Archive): $($dataBlocks -join ', '). Введи пароль архива, когда его спросят"
    & (Join-Path $Root 'scripts\windows\data-octopus.ps1') -Import $Archive -Blocks ($dataBlocks -join ',') -OnConflict $OnConflict
}

Assert-Environment
Write-Step 'Проверка установщика'
Test-PackageIntegrity
Write-Step 'Docker Desktop'
Install-DockerDesktop
Write-Step 'Код'
$root = Resolve-InstallDir
Assert-SingleInstallation -Target $root
Expand-Application -Target $root
if ($Git) {
    Write-Step 'Связь с git'
    Sync-Repository -Target $root
}
Register-OctopusInstallation -Root $root
$catalog = Get-OctopusBlockCatalog
Write-Step 'Блоки'
$selected = Select-Blocks -Root $root -Catalog $catalog
Write-Host "Ставятся: $($selected -join ', ')"
Initialize-Settings -Root $root -Selected $selected
$archive = Find-DataArchive
$onConflict = 'newer'
if ($archive) {
    # Проверять надо до запуска: он сам создаёт базу. На новом стенде есть только стартовые
    # записи, поэтому спорить с архивом нечему
    Start-OctopusDockerEngine
    if (-not (Test-OctopusHasData -Root $root)) { $onConflict = 'archive' }
}
Write-Step 'Сборка и запуск стенда'
& (Join-Path $root 'scripts\windows\start-octopus.ps1') -Build
if ($LASTEXITCODE -ne 0) {
    throw 'Стенд не запустился, подробности в .local\logs\start-octopus.log'
}
if ($archive) {
    Write-Step 'Данные'
    Import-Data -Root $root -Catalog $catalog -Selected $selected -Archive $archive -OnConflict $onConflict
}
if (-not $NoShortcuts) {
    Write-Step 'Ярлыки'
    $shortcutArgs = @{ NoDesktop = $NoDesktop; NoStartMenu = $NoStartMenu; NoAutostart = $NoAutostart }
    & (Join-Path $root 'scripts\windows\install-shortcuts.ps1') @shortcutArgs
}
Write-Step 'Готово'
Write-Host "«Осьминог» установлен в $root. Web UI: http://127.0.0.1:3000"
Write-Host 'Ежедневная резервная копия: scripts\windows\backup-octopus.ps1 -Install (см. docs\backup.md)'
