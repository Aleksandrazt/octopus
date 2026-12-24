<#
.SYNOPSIS
    Запуск Docker Desktop и ожидание движка: общее для запуска, установки и удаления стенда
#>

$ErrorActionPreference = 'Stop'

$script:DockerDesktopExe = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
$script:PollSeconds = 5
$script:StartMutexName = 'Local\OctopusQuickStart'

function Get-OctopusStartMutexName {
    <#
    .SYNOPSIS
        Имя мьютекса, который не даёт запускать и удалять стенд одновременно
    #>
    return $script:StartMutexName
}

function Test-OctopusDockerEngine {
    <#
    .SYNOPSIS
        Проверяет, что движок Docker отвечает на запросы
    #>
    & cmd.exe /d /c 'docker info >nul 2>&1'
    return $LASTEXITCODE -eq 0
}

function Test-OctopusDockerInstalled {
    <#
    .SYNOPSIS
        Есть ли Docker Desktop или команда docker с подкомандой compose
    #>
    if (Test-Path -LiteralPath $script:DockerDesktopExe) {
        return $true
    }
    if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
        return $false
    }
    & cmd.exe /d /c 'docker compose version >nul 2>&1'
    return $LASTEXITCODE -eq 0
}

function Start-OctopusDockerEngine {
    <#
    .SYNOPSIS
        Запускает Docker Desktop, если движок не отвечает, и ждёт готовности

    .PARAMETER Log
        Куда сообщать о ходе запуска; по умолчанию в консоль.
    #>
    param(
        [int]$TimeoutSeconds = 300,
        [scriptblock]$Log = { param($Message) Write-Host $Message }
    )
    if (Test-OctopusDockerEngine) {
        return
    }
    if (Get-Process -Name 'Docker Desktop' -ErrorAction SilentlyContinue) {
        & $Log 'Docker Desktop уже запущен, жду готовности движка'
    }
    elseif (Test-Path -LiteralPath $script:DockerDesktopExe) {
        & $Log 'Запускаю Docker Desktop'
        Start-Process -FilePath $script:DockerDesktopExe | Out-Null
    }
    else {
        throw "Не найден Docker Desktop: $($script:DockerDesktopExe)"
    }
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while (-not (Test-OctopusDockerEngine)) {
        if ((Get-Date) -gt $deadline) {
            throw "Docker не ответил за $TimeoutSeconds с"
        }
        Start-Sleep -Seconds $script:PollSeconds
    }
    & $Log 'Движок Docker готов'
}

Export-ModuleMember -Function Get-OctopusStartMutexName, Test-OctopusDockerEngine,
    Test-OctopusDockerInstalled, Start-OctopusDockerEngine
