<#
.SYNOPSIS
    Запускает стенд «Дирижёр»: Docker Desktop, контейнеры и Web UI

.DESCRIPTION
    Скрипт запускает Docker Desktop, если он ещё не работает, ждёт готовности движка и
    выполняет `docker compose up -d --wait` из корня репозитория. Web UI собирается в
    контейнер `web` и открывается на http://127.0.0.1:3000.

    Если в .env задан CONDUCTOR_BLOCKS, поднимаются только ядро и выбранные блоки
    (каталог блоков — scripts/windows/blocks.json), иначе весь стенд.

    Одновременно выполняется только один запуск: второй ждёт окончания первого, а затем
    повторяет `docker compose up`, который для уже поднятого стенда ничего не меняет.
    Ход запуска пишется в .local/logs/start-conductor.log.

.PARAMETER Build
    Пересобрать образы, включая Web UI (`docker compose up --build`).

.PARAMETER OpenBrowser
    Открыть Web UI в браузере после успешного запуска.

.PARAMETER Background
    Фоновый режим для автозапуска: без ожидания нажатия клавиши, об ошибке сообщает окно.

.PARAMETER DockerTimeoutSeconds
    Сколько секунд ждать готовности Docker Desktop.
#>
[CmdletBinding()]
param(
    [switch]$Build,
    [switch]$OpenBrowser,
    [switch]$Background,
    [ValidateRange(10, 3600)]
    [int]$DockerTimeoutSeconds = 300
)

$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'ConductorBlocks.psm1') -Force

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$LogDir = Join-Path $RepoRoot '.local\logs'
$LogFile = Join-Path $LogDir 'start-conductor.log'
$LogMaxBytes = 2MB
$WebUiUrl = 'http://127.0.0.1:3000'
$MutexName = 'Local\ConductorQuickStart'
$MutexWaitMinutes = 30
$DockerPollSeconds = 5
$DockerDesktopExe = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'

function Initialize-Log {
    <#
    .SYNOPSIS
        Создаёт каталог журнала и обрезает журнал, если он вырос
    #>
    New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
    if ((Test-Path -LiteralPath $LogFile) -and (Get-Item -LiteralPath $LogFile).Length -gt $LogMaxBytes) {
        Move-Item -LiteralPath $LogFile -Destination "$LogFile.old" -Force
    }
}

function Write-Log {
    <#
    .SYNOPSIS
        Пишет строку в консоль и в журнал запуска
    #>
    param([Parameter(Mandatory)][string]$Message)
    $line = '{0:yyyy-MM-dd HH:mm:ss} {1}' -f (Get-Date), $Message
    Write-Host $line
    Add-Content -LiteralPath $LogFile -Value $line -Encoding UTF8
}

function Test-DockerEngine {
    <#
    .SYNOPSIS
        Проверяет, что движок Docker отвечает на запросы
    #>
    & cmd.exe /d /c 'docker info >nul 2>&1'
    return $LASTEXITCODE -eq 0
}

function Start-DockerDesktop {
    <#
    .SYNOPSIS
        Запускает Docker Desktop, если его процесс ещё не работает
    #>
    if (Get-Process -Name 'Docker Desktop' -ErrorAction SilentlyContinue) {
        Write-Log 'Docker Desktop уже запущен, жду готовности движка'
        return
    }
    if (-not (Test-Path -LiteralPath $DockerDesktopExe)) {
        throw "Не найден Docker Desktop: $DockerDesktopExe"
    }
    Write-Log 'Запускаю Docker Desktop'
    Start-Process -FilePath $DockerDesktopExe | Out-Null
}

function Wait-DockerEngine {
    <#
    .SYNOPSIS
        Ждёт готовности движка Docker не дольше заданного времени
    #>
    $deadline = (Get-Date).AddSeconds($DockerTimeoutSeconds)
    while (-not (Test-DockerEngine)) {
        if ((Get-Date) -gt $deadline) {
            throw "Docker не ответил за $DockerTimeoutSeconds с"
        }
        Start-Sleep -Seconds $DockerPollSeconds
    }
    Write-Log 'Движок Docker готов'
}

function Get-SelectedServices {
    <#
    .SYNOPSIS
        Контейнеры выбранных блоков или пустой список, если CONDUCTOR_BLOCKS не задан
    #>
    $selection = Get-DotEnvValue -Path (Join-Path $RepoRoot '.env') -Name 'CONDUCTOR_BLOCKS'
    if (-not $selection) {
        return @()
    }
    $catalog = Get-ConductorBlockCatalog
    $blocks = Resolve-ConductorBlocks -Catalog $catalog -Names @($selection)
    Write-Log ('Блоки стенда: {0}' -f ($blocks -join ', '))
    return Get-ConductorComposeServices -Catalog $catalog -Blocks $blocks
}

function Invoke-ComposeUp {
    <#
    .SYNOPSIS
        Поднимает стенд через docker compose и пишет вывод в журнал
    #>
    $composeArgs = @('compose', '--progress', 'plain', 'up', '-d', '--wait')
    if ($Build) {
        $composeArgs += '--build'
    }
    $composeArgs += Get-SelectedServices
    $command = 'docker {0} >> "{1}" 2>&1' -f ($composeArgs -join ' '), $LogFile
    Write-Log ('Выполняю: docker {0}' -f ($composeArgs -join ' '))
    Push-Location -LiteralPath $RepoRoot
    try {
        & cmd.exe /d /c $command
        if ($LASTEXITCODE -ne 0) {
            throw "docker compose завершился с кодом $LASTEXITCODE, подробности в $LogFile"
        }
    }
    finally {
        Pop-Location
    }
    Write-Log "Стенд запущен, Web UI: $WebUiUrl"
}

function Enter-StartLock {
    <#
    .SYNOPSIS
        Захватывает именованный мьютекс, чтобы запуски не шли параллельно

    .DESCRIPTION
        Журнал общий для всех запусков, поэтому до захвата мьютекса сообщения
        выводятся только в консоль
    #>
    $mutex = New-Object System.Threading.Mutex($false, $MutexName)
    try {
        if (-not $mutex.WaitOne(0)) {
            Write-Host 'Стенд уже запускается в другом окне, жду его завершения'
            if (-not $mutex.WaitOne([TimeSpan]::FromMinutes($MutexWaitMinutes))) {
                $mutex.Dispose()
                throw "Предыдущий запуск не завершился за $MutexWaitMinutes мин"
            }
        }
    }
    catch [System.Threading.AbandonedMutexException] {
        Write-Host 'Предыдущий запуск прервался, продолжаю'
    }
    return $mutex
}

function Show-Failure {
    <#
    .SYNOPSIS
        Сообщает об ошибке запуска так, чтобы её заметили в обоих режимах
    #>
    param([Parameter(Mandatory)][string]$Message)
    if ($Background) {
        Add-Type -AssemblyName System.Windows.Forms
        [System.Windows.Forms.MessageBox]::Show(
            "$Message`n`nЖурнал: $LogFile",
            'Дирижёр: стенд не запустился',
            'OK',
            'Error'
        ) | Out-Null
        return
    }
    Write-Host ''
    Write-Host "Ошибка: $Message" -ForegroundColor Red
    Write-Host "Журнал: $LogFile"
    Read-Host 'Нажми Enter, чтобы закрыть окно' | Out-Null
}

$lock = $null
try {
    $lock = Enter-StartLock
    Initialize-Log
    Write-Log ('--- Запуск стенда (Build={0}, Background={1}) ---' -f [bool]$Build, [bool]$Background)
    if (-not (Test-DockerEngine)) {
        Start-DockerDesktop
        Wait-DockerEngine
    }
    Invoke-ComposeUp
    if ($OpenBrowser) {
        Start-Process $WebUiUrl
    }
}
catch {
    $message = $_.Exception.Message
    if ($lock) {
        Write-Log "Ошибка: $message"
    }
    Show-Failure -Message $message
    exit 1
}
finally {
    if ($lock) {
        $lock.ReleaseMutex()
        $lock.Dispose()
    }
}
