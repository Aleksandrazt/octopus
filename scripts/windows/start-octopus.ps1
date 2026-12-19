<#
.SYNOPSIS
    Запускает стенд «Осьминог»: Docker Desktop, контейнеры и Web UI

.DESCRIPTION
    Скрипт запускает Docker Desktop, если он ещё не работает, ждёт готовности движка и
    выполняет `docker compose up -d --wait` из корня репозитория. Web UI собирается в
    контейнер `web` и открывается на http://127.0.0.1:3000.

    Если в .env задан OCTOPUS_BLOCKS, поднимаются только ядро и выбранные блоки
    (каталог блоков — scripts/windows/blocks.json), иначе весь стенд.

    Одновременно выполняется только один запуск: второй ждёт окончания первого, а затем
    повторяет `docker compose up`, который для уже поднятого стенда ничего не меняет.
    Ход запуска пишется в .local/logs/start-octopus.log.

.PARAMETER Build
    Пересобрать образы, включая Web UI (`docker compose up --build`).

.PARAMETER OpenBrowser
    Открыть Web UI в браузере после успешного запуска.

.PARAMETER Background
    Фоновый режим для автозапуска: без ожидания нажатия клавиши. Об успехе сообщает
    уведомление Windows, нажатие на него открывает Web UI; об ошибке — окно.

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
Import-Module (Join-Path $PSScriptRoot 'OctopusBlocks.psm1') -Force

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$LogDir = Join-Path $RepoRoot '.local\logs'
$LogFile = Join-Path $LogDir 'start-octopus.log'
$LogMaxBytes = 2MB
$WebUiUrl = 'http://127.0.0.1:3000'
$MutexName = 'Local\OctopusQuickStart'
$MutexWaitMinutes = 30
$DockerPollSeconds = 5
$DockerDesktopExe = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
# Уведомление показывается от имени Windows PowerShell: своего ярлыка с AppUserModelID у
# стенда нет, а без зарегистрированного отправителя Windows уведомление не покажет
$ToastAppId = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe'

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
        Контейнеры выбранных блоков или пустой список, если OCTOPUS_BLOCKS не задан

    .DESCRIPTION
        Заодно обновляет .env.blocks: адреса невыбранных блоков в нём пустые
    #>
    $selection = Get-DotEnvValue -Path (Join-Path $RepoRoot '.env') -Name 'OCTOPUS_BLOCKS'
    $catalog = Get-OctopusBlockCatalog
    $blocks = Resolve-OctopusBlocks -Catalog $catalog -Names @($selection)
    Write-OctopusBlockAddresses -RepoRoot $RepoRoot -Catalog $catalog -Blocks $blocks
    if (-not $selection) {
        return @()
    }
    Write-Log ('Блоки стенда: {0}' -f ($blocks -join ', '))
    return Get-OctopusComposeServices -Catalog $catalog -Blocks $blocks
}

function Get-UnselectedServices {
    <#
    .SYNOPSIS
        Контейнеры блоков, не выбранных в OCTOPUS_BLOCKS; без выбора — пустой список
    #>
    $selection = Get-DotEnvValue -Path (Join-Path $RepoRoot '.env') -Name 'OCTOPUS_BLOCKS'
    if (-not $selection) {
        return @()
    }
    $catalog = Get-OctopusBlockCatalog
    $blocks = Resolve-OctopusBlocks -Catalog $catalog -Names @($selection)
    return Get-OctopusUnselectedServices -Catalog $catalog -Blocks $blocks
}

function Invoke-Compose {
    <#
    .SYNOPSIS
        Выполняет docker compose с аргументами и пишет вывод в журнал
    #>
    param([Parameter(Mandatory)][string[]]$Arguments)
    $composeArgs = @('compose', '--progress', 'plain') + $Arguments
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
}

function Invoke-ComposeUp {
    <#
    .SYNOPSIS
        Поднимает стенд через docker compose и останавливает контейнеры убранных блоков

    .DESCRIPTION
        Остановленный контейнер блока сохраняет данные и снова запускается, когда блок
        возвращают в OCTOPUS_BLOCKS. Остальные сервисы уже пересозданы с пустым адресом
        блока и к нему не обращаются.
    #>
    $upArgs = @('up', '-d', '--wait')
    if ($Build) {
        $upArgs += '--build'
    }
    Invoke-Compose -Arguments ($upArgs + (Get-SelectedServices))
    $unselected = Get-UnselectedServices
    if ($unselected.Count -gt 0) {
        Invoke-Compose -Arguments (@('stop') + $unselected)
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

function Format-Elapsed {
    <#
    .SYNOPSIS
        Длительность запуска по-русски: «45 с» или «1 мин 16 с»
    #>
    param([Parameter(Mandatory)][TimeSpan]$Elapsed)
    $seconds = [int][Math]::Round($Elapsed.TotalSeconds)
    if ($seconds -lt 60) {
        return "$seconds с"
    }
    return '{0} мин {1} с' -f [Math]::Floor($seconds / 60), ($seconds % 60)
}

function Show-Success {
    <#
    .SYNOPSIS
        Сообщает уведомлением Windows, что стенд поднялся; нажатие открывает Web UI

    .DESCRIPTION
        Стенд к этому моменту уже работает, поэтому сбой показа уведомления (например,
        уведомления выключены в настройках Windows) только пишется в журнал
    #>
    param([Parameter(Mandatory)][TimeSpan]$Elapsed)
    $url = [Security.SecurityElement]::Escape($WebUiUrl)
    $text = [Security.SecurityElement]::Escape("Стенд поднялся за $(Format-Elapsed -Elapsed $Elapsed). Нажми, чтобы открыть Web UI")
    $toastXml = @"
<toast activationType="protocol" launch="$url">
  <visual>
    <binding template="ToastGeneric">
      <text>Осьминог запущен</text>
      <text>$text</text>
    </binding>
  </visual>
  <actions>
    <action content="Открыть" activationType="protocol" arguments="$url"/>
  </actions>
</toast>
"@
    try {
        [void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
        [void][Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime]
        $xml = New-Object Windows.Data.Xml.Dom.XmlDocument
        $xml.LoadXml($toastXml)
        $toast = New-Object Windows.UI.Notifications.ToastNotification $xml
        [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($ToastAppId).Show($toast)
    }
    catch {
        Write-Log "Не удалось показать уведомление о запуске: $($_.Exception.Message)"
    }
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
            'Осьминог: стенд не запустился',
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
    $startedAt = Get-Date
    Write-Log ('--- Запуск стенда (Build={0}, Background={1}) ---' -f [bool]$Build, [bool]$Background)
    if (-not (Test-DockerEngine)) {
        Start-DockerDesktop
        Wait-DockerEngine
    }
    Invoke-ComposeUp
    if ($OpenBrowser) {
        Start-Process $WebUiUrl
    }
    if ($Background) {
        Show-Success -Elapsed ((Get-Date) - $startedAt)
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
