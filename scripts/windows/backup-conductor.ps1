<#
.SYNOPSIS
    Резервная копия стенда «Дирижёр», восстановление и ежедневная задача в Планировщике

.DESCRIPTION
    Без ключей создаёт зашифрованную копию: `docker compose run --rm backup create`.
    Копии лежат в BACKUP_DIR (по умолчанию backups в корне репозитория), хранятся
    последние BACKUP_KEEP (14). Пароль копий — BACKUP_PASSPHRASE в корневом .env.
    Ход работы пишется в .local/logs/backup-conductor.log. Формат и порядок действий
    описаны в docs/backup.md. Docker Desktop должен быть запущен.

.PARAMETER Install
    Зарегистрировать ежедневную задачу в Планировщике Windows (права администратора
    не нужны). Пропущенный запуск выполняется, когда компьютер снова включён.

.PARAMETER At
    Время ежедневного запуска для -Install, например 03:00.

.PARAMETER Uninstall
    Удалить задачу из Планировщика.

.PARAMETER Verify
    Проверить копию (имя файла или latest), ничего не меняя на стенде.

.PARAMETER Restore
    Восстановить стенд из копии (имя файла или latest): остановить сервисы, заменить
    базу, секреты и файлы и снова поднять стенд. Спрашивает подтверждение.

.PARAMETER Yes
    Восстановить без вопроса о подтверждении.
#>
[CmdletBinding(DefaultParameterSetName = 'Create')]
param(
    [Parameter(ParameterSetName = 'Install', Mandatory)]
    [switch]$Install,
    [Parameter(ParameterSetName = 'Install')]
    [ValidatePattern('^\d{2}:\d{2}$')]
    [string]$At = '03:00',
    [Parameter(ParameterSetName = 'Uninstall', Mandatory)]
    [switch]$Uninstall,
    [Parameter(ParameterSetName = 'Verify', Mandatory)]
    [string]$Verify,
    [Parameter(ParameterSetName = 'Restore', Mandatory)]
    [string]$Restore,
    [Parameter(ParameterSetName = 'Restore')]
    [switch]$Yes
)

$ErrorActionPreference = 'Stop'

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$LogDir = Join-Path $RepoRoot '.local\logs'
$LogFile = Join-Path $LogDir 'backup-conductor.log'
$LogMaxBytes = 2MB
$TaskName = 'Дирижёр — резервная копия'
$PowerShellExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$BackupRun = 'run', '--rm', '--build', 'backup'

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
        Пишет строку в консоль и в журнал
    #>
    param([Parameter(Mandatory)][AllowEmptyString()][string]$Message)
    $line = '{0:yyyy-MM-dd HH:mm:ss} {1}' -f (Get-Date), $Message
    Write-Host $line
    Add-Content -LiteralPath $LogFile -Value $line -Encoding UTF8
}

function Invoke-Compose {
    <#
    .SYNOPSIS
        Запускает docker compose из корня репозитория и проверяет код завершения

    .PARAMETER Interactive
        Оставить вывод в консоли, не перехватывая его: команде нужен терминал для
        подтверждения или пароля. Без ключа вывод пишется в журнал.
    #>
    param(
        [Parameter(Mandatory)][string[]]$Arguments,
        [switch]$Interactive
    )
    Write-Log "docker compose $($Arguments -join ' ')"
    Push-Location $RepoRoot
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        if ($Interactive) {
            & docker compose @Arguments
        }
        else {
            & docker compose @Arguments 2>&1 | ForEach-Object { Write-Log "$_" }
        }
        $exitCode = $LASTEXITCODE
    }
    finally {
        $ErrorActionPreference = $previous
        Pop-Location
    }
    if ($exitCode -ne 0) {
        throw "docker compose $($Arguments[0]) завершился с кодом $exitCode"
    }
}

function Register-BackupTask {
    <#
    .SYNOPSIS
        Создаёт или обновляет ежедневную задачу Планировщика для текущего пользователя
    #>
    $arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$PSCommandPath`""
    $action = New-ScheduledTaskAction -Execute $PowerShellExe -Argument $arguments -WorkingDirectory $RepoRoot
    $trigger = New-ScheduledTaskTrigger -Daily -At $At
    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -DontStopIfGoingOnBatteries `
        -AllowStartIfOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 2)
    $principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive
    Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings `
        -Principal $principal -Description 'Ежедневная зашифрованная копия стенда «Дирижёр»' -Force | Out-Null
    Write-Log "Задача «$TaskName» запускается ежедневно в $At"
}

Initialize-Log
try {
    switch ($PSCmdlet.ParameterSetName) {
        'Install' { Register-BackupTask }
        'Uninstall' {
            Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
            Write-Log "Задача «$TaskName» удалена"
        }
        'Verify' { Invoke-Compose -Interactive -Arguments ($BackupRun + 'verify', $Verify) }
        'Restore' {
            Invoke-Compose -Arguments 'stop'
            try {
                $restoreArguments = $BackupRun + 'restore', $Restore
                if ($Yes) { $restoreArguments += '--yes' }
                Invoke-Compose -Interactive -Arguments $restoreArguments
            }
            catch {
                Write-Log 'Стенд остановлен. После исправления повтори восстановление или запусти стенд: docker compose up -d --wait'
                throw
            }
            Invoke-Compose -Arguments 'up', '-d', '--wait'
            Write-Log 'Стенд восстановлен и запущен'
        }
        default {
            Invoke-Compose -Arguments ($BackupRun + 'create')
            Write-Log 'Копия создана'
        }
    }
}
catch {
    Write-Log "Ошибка: $($_.Exception.Message)"
    exit 1
}
