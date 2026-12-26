<#
.SYNOPSIS
    Поиск, регистрация и удаление установленного «Осьминога»

.DESCRIPTION
    Проект Compose у стенда один на весь компьютер, поэтому вторая копия в другой папке
    подключилась бы к томам первой. Модуль находит уже стоящую копию, а при удалении
    сверяет, что контейнеры запущены именно из удаляемой папки.
#>

$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'OctopusBlocks.psm1')
Import-Module (Join-Path $PSScriptRoot 'OctopusDocker.psm1')

$script:UninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Octopus'
$script:ProductName = 'Осьминог'
$script:InstallFolderName = 'octopus'
$script:ComposeFile = 'docker-compose.yaml'
$script:DefaultProject = 'octopus'
$script:ProjectLabel = 'com.docker.compose.project'
$script:PowerShellExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$script:ShortcutFolders = 'Desktop', 'Startup', 'Programs'
# Папки пользователя из .env: если они лежат внутри установки, их можно сохранить
$script:KeptFolders = [ordered]@{
    BACKUP_DIR        = '.\backups'
    EXPORT_DIR        = '.\exports'
    TRACKER_MEDIA_DIR = ''
}
# Удаляются последними: по ним прерванное удаление узнаёт установку и запускается снова
$script:LastRemoved = 'docker-compose.yaml', '.env', 'scripts'
# Отметка в реестре: данные уже стёрты, осталось дочистить папку
$script:RemovalMark = 'RemovalStarted'
$script:MoveAttempts = 5
$script:MovePauseMilliseconds = 500

function Get-NormalizedPath {
    <#
    .SYNOPSIS
        Полный путь без завершающей черты; у корня диска она остаётся
    #>
    param([Parameter(Mandatory)][string]$Path)
    $full = [System.IO.Path]::GetFullPath($Path)
    if ($full -eq [System.IO.Path]::GetPathRoot($full)) {
        return $full
    }
    return $full.TrimEnd('\')
}

function Test-PathInside {
    <#
    .SYNOPSIS
        Лежит ли путь внутри папки или совпадает с ней
    #>
    param(
        [Parameter(Mandatory)][string]$Path,
        [Parameter(Mandatory)][string]$Folder
    )
    $inner = (Get-NormalizedPath -Path $Path).TrimEnd('\') + '\'
    $outer = (Get-NormalizedPath -Path $Folder).TrimEnd('\') + '\'
    return $inner.StartsWith($outer, [System.StringComparison]::OrdinalIgnoreCase)
}

function Test-OctopusFolder {
    <#
    .SYNOPSIS
        Похожа ли папка на установку «Осьминога»: есть её Compose и скрипт запуска
    #>
    param([Parameter(Mandatory)][AllowEmptyString()][string]$Path)
    if (-not $Path) {
        return $false
    }
    $compose = Join-Path $Path $script:ComposeFile
    return (Test-Path -LiteralPath $compose -PathType Leaf) -and
        (Test-Path -LiteralPath (Join-Path $Path 'scripts\windows\start-octopus.ps1') -PathType Leaf) -and
        [bool](Select-String -LiteralPath $compose -Pattern '^name:\s*octopus\s*$' -Quiet)
}

function Test-OctopusClone {
    <#
    .SYNOPSIS
        Это клон git-репозитория: его код нельзя ни перезаписывать, ни удалять
    #>
    param([Parameter(Mandatory)][string]$Path)
    return Test-Path -LiteralPath (Join-Path $Path '.git')
}

function Resolve-OctopusInstallTarget {
    <#
    .SYNOPSIS
        Папка установки по выбранной: в занятой чужими файлами создаётся подпапка octopus
    #>
    param([Parameter(Mandatory)][string]$Path)
    $trimmed = $Path.Trim().Trim('"')
    if ($trimmed -notmatch '^[A-Za-z]:\\') {
        throw 'Укажи полный путь на диске этого компьютера, например D:\octopus'
    }
    $target = Get-NormalizedPath -Path $trimmed
    if (-not (Test-Path -LiteralPath ([System.IO.Path]::GetPathRoot($target)))) {
        throw "Нет диска $([System.IO.Path]::GetPathRoot($target))"
    }
    if (Test-Path -LiteralPath $target -PathType Leaf) {
        throw "$target — это файл, а нужна папка"
    }
    $isRoot = $target -eq [System.IO.Path]::GetPathRoot($target)
    $occupied = (Test-Path -LiteralPath $target) -and @(Get-ChildItem -LiteralPath $target -Force).Count -gt 0
    if ($isRoot -or ($occupied -and -not (Test-OctopusFolder -Path $target))) {
        $target = Join-Path $target $script:InstallFolderName
        if ((Test-Path -LiteralPath $target) -and @(Get-ChildItem -LiteralPath $target -Force).Count -gt 0 -and
            -not (Test-OctopusFolder -Path $target)) {
            throw "Папка $target занята другими файлами. Выбери другую"
        }
    }
    foreach ($system in @($env:SystemRoot, $env:ProgramFiles, ${env:ProgramFiles(x86)}) | Where-Object { $_ }) {
        if (Test-PathInside -Path $target -Folder $system) {
            throw "В $system нужны права администратора. Выбери другую папку"
        }
    }
    return $target
}

function Get-RegisteredRoot {
    <#
    .SYNOPSIS
        Папка установки из списка приложений Windows или пустая строка
    #>
    $record = Get-ItemProperty -LiteralPath $script:UninstallKey -ErrorAction SilentlyContinue
    if ($record) { return [string]$record.InstallLocation }
    return ''
}

function Get-ShortcutFiles {
    <#
    .SYNOPSIS
        Ярлыки рабочего стола, автозагрузки и меню «Пуск» с их аргументами
    #>
    $shell = New-Object -ComObject WScript.Shell
    foreach ($folder in $script:ShortcutFolders) {
        $path = [Environment]::GetFolderPath($folder)
        if (-not $path) { continue }
        foreach ($file in Get-ChildItem -LiteralPath $path -Filter '*.lnk' -File -ErrorAction SilentlyContinue) {
            [pscustomobject]@{
                Path      = $file.FullName
                Folder    = $folder
                Arguments = [string]$shell.CreateShortcut($file.FullName).Arguments
            }
        }
    }
}

function Get-RootShortcuts {
    <#
    .SYNOPSIS
        Ярлыки, которые запускают скрипты из этой папки
    #>
    param([Parameter(Mandatory)][string]$Root)
    $scripts = (Join-Path $Root 'scripts\windows') + '\'
    return @(Get-ShortcutFiles | Where-Object {
            $_.Arguments.IndexOf($scripts, [System.StringComparison]::OrdinalIgnoreCase) -ge 0
        })
}

function Get-OctopusShortcutChoice {
    <#
    .SYNOPSIS
        Какие ярлыки есть у установки: обновление не возвращает те, от которых отказались

    .OUTPUTS
        Таблица «папка ярлыков → есть ли там ярлык»
    #>
    param([Parameter(Mandatory)][string]$Root)
    $folders = @(Get-RootShortcuts -Root $Root | ForEach-Object { $_.Folder })
    $registered = Get-RegisteredRoot
    # Прежние версии не писали себя в реестр и не умели класть ярлык в «Пуск», так что
    # его отсутствие у них не означает отказ
    $isOldVersion = -not $registered -or (Get-NormalizedPath -Path $registered) -ne (Get-NormalizedPath -Path $Root)
    return @{
        Desktop  = $folders -contains 'Desktop'
        Startup  = $folders -contains 'Startup'
        Programs = $isOldVersion -or $folders -contains 'Programs'
    }
}

function Test-RemovalStarted {
    <#
    .SYNOPSIS
        Прервалось ли удаление этой папки, когда данные уже были стёрты
    #>
    param([Parameter(Mandatory)][AllowEmptyString()][string]$Root)
    if (-not $Root -or -not (Test-Path -LiteralPath $Root -PathType Container)) { return $false }
    $record = Get-ItemProperty -LiteralPath $script:UninstallKey -ErrorAction SilentlyContinue
    return [bool]($record -and $record.PSObject.Properties[$script:RemovalMark] -and
        (Get-NormalizedPath -Path $record.InstallLocation) -eq (Get-NormalizedPath -Path $Root))
}

function Get-ShortcutRoots {
    <#
    .SYNOPSIS
        Папки установок, на которые указывают ярлыки запуска
    #>
    foreach ($shortcut in Get-ShortcutFiles) {
        if ($shortcut.Arguments -match '-File "([^"]+)\\scripts\\windows\\start-octopus\.ps1"') {
            $Matches[1]
        }
    }
}

function Get-OctopusProjectName {
    <#
    .SYNOPSIS
        Имя проекта Compose: из окружения, .env или имя по умолчанию
    #>
    param([Parameter(Mandatory)][string]$Root)
    if ($env:COMPOSE_PROJECT_NAME) {
        return $env:COMPOSE_PROJECT_NAME
    }
    $configured = Get-DotEnvValue -Path (Join-Path $Root '.env') -Name 'COMPOSE_PROJECT_NAME'
    if ($configured) { return $configured }
    return $script:DefaultProject
}

function Invoke-DockerList {
    <#
    .SYNOPSIS
        Строки вывода команды docker; ошибка команды останавливает работу
    #>
    param([Parameter(Mandatory)][string[]]$Arguments)
    # Docker пишет в UTF-8, а PowerShell читает вывод в кодировке консоли: без этого
    # папка с кириллицей в пути не совпала бы сама с собой
    $previous = [Console]::OutputEncoding
    [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
    try {
        $lines = @(& docker @Arguments)
    }
    finally {
        [Console]::OutputEncoding = $previous
    }
    if ($LASTEXITCODE -ne 0) {
        throw "docker $($Arguments -join ' ') завершился с кодом $LASTEXITCODE"
    }
    return @($lines | Where-Object { $_ } | Select-Object -Unique)
}

function Get-ProjectRoots {
    <#
    .SYNOPSIS
        Папки, из которых запущены контейнеры проекта Compose
    #>
    param([Parameter(Mandatory)][string]$Project)
    return @(Invoke-DockerList -Arguments @(
            'ps', '-a', '--filter', "label=$($script:ProjectLabel)=$Project",
            '--format', '{{.Label `com.docker.compose.project.working_dir`}}'))
}

function Test-OctopusHasData {
    <#
    .SYNOPSIS
        Есть ли на компьютере база стенда: у новой установки её ещё нет
    #>
    param([Parameter(Mandatory)][string]$Root)
    $volume = '{0}_postgres_data' -f (Get-OctopusProjectName -Root $Root)
    return @(Invoke-DockerList -Arguments @('volume', 'ls', '-q')) -contains $volume
}

function Find-OctopusInstallation {
    <#
    .SYNOPSIS
        Папка уже установленного «Осьминога» или пустая строка

    .DESCRIPTION
        Смотрит список приложений Windows, контейнеры (если Docker запущен), ярлыки и папку
        по умолчанию: установки прежних версий в списке приложений не записаны.
    #>
    $candidates = @(Get-RegisteredRoot)
    if ((Get-Command docker -ErrorAction SilentlyContinue) -and (Test-OctopusDockerEngine)) {
        $candidates += Get-ProjectRoots -Project $script:DefaultProject
    }
    $candidates += @(Get-ShortcutRoots)
    $candidates += Join-Path $env:USERPROFILE $script:InstallFolderName
    foreach ($candidate in $candidates) {
        if ((Test-OctopusFolder -Path ([string]$candidate)) -or (Test-RemovalStarted -Root ([string]$candidate))) {
            return Get-NormalizedPath -Path $candidate
        }
    }
    return ''
}

function Register-OctopusInstallation {
    <#
    .SYNOPSIS
        Записывает установку в список приложений Windows с командой удаления
    #>
    param([Parameter(Mandatory)][string]$Root)
    $wizard = Join-Path $Root 'scripts\windows\setup-octopus.ps1'
    $command = '"{0}" -NoProfile -STA -ExecutionPolicy Bypass -WindowStyle Hidden -File "{1}" -Uninstall' -f $script:PowerShellExe, $wizard
    New-Item -Path $script:UninstallKey -Force | Out-Null
    $values = @{
        DisplayName     = $script:ProductName
        DisplayIcon     = Join-Path $Root 'scripts\windows\octopus.ico'
        InstallLocation = $Root
        UninstallString = $command
        InstallDate     = Get-Date -Format 'yyyyMMdd'
    }
    foreach ($name in $values.Keys) {
        Set-ItemProperty -LiteralPath $script:UninstallKey -Name $name -Value $values[$name]
    }
    foreach ($name in 'NoModify', 'NoRepair') {
        Set-ItemProperty -LiteralPath $script:UninstallKey -Name $name -Value 1 -Type DWord
    }
}

function Assert-StandOwner {
    <#
    .SYNOPSIS
        Останавливает удаление, если контейнеры или тома принадлежат копии из другой папки
    #>
    param(
        [Parameter(Mandatory)][string]$Root,
        [Parameter(Mandatory)][string]$Project
    )
    $owners = @(Get-ProjectRoots -Project $Project)
    $foreign = @($owners | Where-Object { (Get-NormalizedPath -Path $_) -ne $Root })
    if ($foreign.Count -gt 0) {
        throw "Стенд запущен из другой папки: $($foreign -join ', '). Удаляй «Осьминога» оттуда"
    }
    if ($owners.Count -gt 0) {
        return
    }
    $volumes = @(Invoke-DockerList -Arguments @('volume', 'ls', '-q', '--filter', "label=$($script:ProjectLabel)=$Project"))
    $registered = Get-RegisteredRoot
    if ($volumes.Count -gt 0 -and (-not $registered -or (Get-NormalizedPath -Path $registered) -ne $Root)) {
        throw "Контейнеров нет, и непонятно, чьи это данные в Docker. Запусти «Осьминога» из $Root и повтори удаление"
    }
}

function Remove-DockerStand {
    <#
    .SYNOPSIS
        Удаляет контейнеры, тома, сети и собранные образы проекта Compose

    .DESCRIPTION
        Всё ищется по метке проекта, поэтому не зависит от .env и профилей Compose.
    #>
    param([Parameter(Mandatory)][string]$Project)
    $filter = @('--filter', "label=$($script:ProjectLabel)=$Project")
    $steps = @(
        @{ Title = 'Контейнеры'; List = @('ps', '-aq'); Remove = @('rm', '-f') }
        @{ Title = 'Данные в томах'; List = @('volume', 'ls', '-q'); Remove = @('volume', 'rm') }
        @{ Title = 'Сети'; List = @('network', 'ls', '-q'); Remove = @('network', 'rm') }
        @{ Title = 'Образы'; List = @('images', '-q'); Remove = @('rmi', '-f') }
    )
    foreach ($step in $steps) {
        $ids = @(Invoke-DockerList -Arguments ($step.List + $filter))
        if ($ids.Count -gt 0) {
            [void](Invoke-DockerList -Arguments ($step.Remove + $ids))
        }
        Write-Host "$($step.Title): удалено $($ids.Count)"
    }
}

function Remove-RootShortcuts {
    <#
    .SYNOPSIS
        Удаляет ярлыки и задачи Планировщика, которые запускают скрипты из этой папки
    #>
    param([Parameter(Mandatory)][string]$Root)
    $scripts = (Join-Path $Root 'scripts\windows') + '\'
    foreach ($shortcut in @(Get-RootShortcuts -Root $Root)) {
        Remove-Item -LiteralPath $shortcut.Path
        Write-Host "Удалён ярлык: $($shortcut.Path)"
    }
    foreach ($task in @(Get-ScheduledTask -TaskPath '\' -ErrorAction SilentlyContinue)) {
        $arguments = [string](@($task.Actions | ForEach-Object { $_.Arguments }) -join ' ')
        if ($arguments.IndexOf($scripts, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) {
            $task | Unregister-ScheduledTask -Confirm:$false
            Write-Host "Удалена задача Планировщика: $($task.TaskName)"
        }
    }
}

function Get-OctopusUserFolders {
    <#
    .SYNOPSIS
        Непустые папки с копиями, архивами и медиа внутри установки

    .DESCRIPTION
        Настройки могут указывать на одну папку или на вложенные: такие выводятся один раз,
        вместе с внешней папкой.
    #>
    param([Parameter(Mandatory)][string]$Root)
    $found = @(foreach ($name in $script:KeptFolders.Keys) {
            $value = Get-DotEnvValue -Path (Join-Path $Root '.env') -Name $name
            if (-not $value) { $value = $script:KeptFolders[$name] }
            if (-not $value) { continue }
            $path = if ([System.IO.Path]::IsPathRooted($value)) { $value } else { Join-Path $Root $value }
            $path = Get-NormalizedPath -Path $path
            if ($path -ne $Root -and (Test-PathInside -Path $path -Folder $Root) -and
                (Test-Path -LiteralPath $path -PathType Container) -and
                @(Get-ChildItem -LiteralPath $path -Force).Count -gt 0) {
                $path
            }
        })
    $kept = @()
    # Внешняя папка короче вложенной, поэтому встречается раньше
    foreach ($path in $found | Sort-Object Length) {
        if (-not ($kept | Where-Object { Test-PathInside -Path $path -Folder $_ })) { $kept += $path }
    }
    return $kept
}

function Assert-FolderRemovable {
    <#
    .SYNOPSIS
        Не даёт удалить папку, внутри которой лежат репозитории пользователя
    #>
    param([Parameter(Mandatory)][string]$Root)
    $envFile = Join-Path $Root '.env'
    if (-not (Test-Path -LiteralPath $envFile)) {
        return
    }
    foreach ($line in [System.IO.File]::ReadAllLines($envFile)) {
        if ($line -match '^\s*(CODE_ROOT_\d+|GIT_SSH_DIR)\s*=\s*(.+)$') {
            $path = $Matches[2].Trim().Trim('"').Trim("'")
            if ([System.IO.Path]::IsPathRooted($path) -and (Test-PathInside -Path $path -Folder $Root)) {
                throw "Внутри установки лежит твоя папка $path ($($Matches[1])). Перенеси её и повтори удаление"
            }
        }
    }
}

function Move-FolderWithRetry {
    <#
    .SYNOPSIS
        Переименовывает папку; короткие блокировки антивируса и индексатора пережидает
    #>
    param(
        [Parameter(Mandatory)][string]$From,
        [Parameter(Mandatory)][string]$To
    )
    for ($attempt = 1; ; $attempt++) {
        try {
            [System.IO.Directory]::Move($From, $To)
            return
        }
        catch {
            if ($attempt -ge $script:MoveAttempts) { throw }
            Start-Sleep -Milliseconds $script:MovePauseMilliseconds
        }
    }
}

function Assert-FolderFree {
    <#
    .SYNOPSIS
        Проверяет до потери данных, что папку ничто не держит: переименовывает её и возвращает
    #>
    param([Parameter(Mandatory)][string]$Root)
    $probe = '{0}-check-{1}' -f $Root, [guid]::NewGuid().ToString('N')
    try {
        Move-FolderWithRetry -From $Root -To $probe
    }
    catch {
        throw "Папка $Root занята другой программой. Закрой открытые из неё файлы, окна и терминалы и повтори удаление. Данные не тронуты"
    }
    try {
        Move-FolderWithRetry -From $probe -To $Root
    }
    catch {
        throw "Папка установки осталась под именем $probe. Переименуй её обратно в $Root и повтори удаление. Данные не тронуты"
    }
}

function Assert-StandRemovable {
    <#
    .SYNOPSIS
        Останавливает контейнеры и проверяет папку; если она занята, запускает их снова

    .DESCRIPTION
        Работающие контейнеры сами держат подключённые к ним папки установки.
    #>
    param(
        [Parameter(Mandatory)][string]$Root,
        [Parameter(Mandatory)][string]$Project,
        [Parameter(Mandatory)][bool]$HasDocker
    )
    $running = @()
    if ($HasDocker) {
        $running = @(Invoke-DockerList -Arguments @('ps', '-q', '--filter', "label=$($script:ProjectLabel)=$Project"))
    }
    try {
        if ($running.Count -gt 0) {
            Write-Host 'Останавливаю контейнеры'
            [void](Invoke-DockerList -Arguments (@('stop') + $running))
        }
        Assert-FolderFree -Root $Root
    }
    catch {
        $reason = $_
        if ($running.Count -gt 0) {
            try { [void](Invoke-DockerList -Arguments (@('start') + $running)) }
            catch { Write-Host 'Контейнеры остались остановленными: запусти «Осьминога» ярлыком' }
        }
        throw $reason
    }
}

function Remove-InstallFolder {
    <#
    .SYNOPSIS
        Удаляет папку установки; копии и архивы при желании переносит рядом

    .OUTPUTS
        Папка с сохранёнными файлами или пустая строка
    #>
    param(
        [Parameter(Mandatory)][string]$Root,
        [switch]$KeepUserFiles
    )
    $saved = ''
    if ($KeepUserFiles) {
        $folders = @(Get-OctopusUserFolders -Root $Root)
        if ($folders.Count -gt 0) {
            # Рядом, а не в «Документах»: на том же диске перенос мгновенный
            $saved = '{0}-saved-{1:yyyyMMdd-HHmmss}' -f $Root, (Get-Date)
            New-Item -ItemType Directory -Path $saved | Out-Null
            foreach ($folder in $folders) {
                # Путь внутри установки сохраняется: у двух папок может быть одно имя
                $destination = Join-Path $saved $folder.Substring($Root.Length).TrimStart('\')
                New-Item -ItemType Directory -Path (Split-Path -Parent $destination) -Force | Out-Null
                Move-Item -LiteralPath $folder -Destination $destination
            }
        }
    }
    try {
        # Directory.Delete не заходит в точки соединения, в отличие от Remove-Item в PowerShell 5.1
        foreach ($item in Get-ChildItem -LiteralPath $Root -Force | Where-Object { $script:LastRemoved -notcontains $_.Name }) {
            if ($item.PSIsContainer) { [System.IO.Directory]::Delete($item.FullName, $true) }
            else { [System.IO.File]::Delete($item.FullName) }
        }
        [System.IO.Directory]::Delete($Root, $true)
    }
    catch {
        $note = if ($saved) { " Копии и архивы уже лежат в $saved." } else { '' }
        throw "Данные удалены, но часть папки $Root осталась: $($_.Exception.GetBaseException().Message)$note Закрой программы, которые её держат, и повтори удаление"
    }
    return $saved
}

function Uninstall-Octopus {
    <#
    .SYNOPSIS
        Удаляет стенд с данными, ярлыки, задачу копирования и папку установки

    .DESCRIPTION
        Из клона репозитория удаляются только стенд и ярлыки, код остаётся. Всё, что может
        помешать, проверяется до удаления данных. Запись в списке приложений стирается
        последней, чтобы прерванное удаление можно было повторить. Если Docker на компьютере
        уже нет, удаляется остальное.

    .OUTPUTS
        Папка с сохранёнными копиями и архивами или пустая строка
    #>
    param(
        [Parameter(Mandatory)][string]$Root,
        [switch]$KeepUserFiles
    )
    $target = Get-NormalizedPath -Path $Root
    $resumed = Test-RemovalStarted -Root $target
    if (-not $resumed -and -not (Test-OctopusFolder -Path $target)) {
        throw "В $target нет установки «Осьминога»"
    }
    $clone = Test-OctopusClone -Path $target
    if (-not $clone) {
        Assert-FolderRemovable -Root $target
    }
    $mutex = New-Object System.Threading.Mutex($false, (Get-OctopusStartMutexName))
    $locked = $false
    try {
        try { $locked = $mutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $locked = $true }
        if (-not $locked) {
            throw 'Стенд сейчас запускается. Дождись конца запуска и повтори удаление'
        }
        $project = Get-OctopusProjectName -Root $target
        Write-Host '== Проверка стенда'
        $hasDocker = (Test-OctopusDockerEngine) -or (Test-OctopusDockerInstalled)
        if ($hasDocker) {
            Start-OctopusDockerEngine
            Assert-StandOwner -Root $target -Project $project
        }
        else {
            Write-Host 'Docker на компьютере не найден: удаляю только папку, ярлыки и задачи'
        }
        if (-not $clone) {
            Assert-StandRemovable -Root $target -Project $project -HasDocker $hasDocker
        }
        if (-not $resumed) {
            Register-OctopusInstallation -Root $target
        }
        if ($hasDocker) {
            Write-Host '== Стенд и данные'
            Remove-DockerStand -Project $project
        }
        Write-Host '== Ярлыки'
        Remove-RootShortcuts -Root $target
        Write-Host '== Папка'
        $saved = ''
        if ($clone) {
            Write-Host "Это клон репозитория, код остался в $target"
        }
        else {
            Set-ItemProperty -LiteralPath $script:UninstallKey -Name $script:RemovalMark -Value 1 -Type DWord
            $saved = Remove-InstallFolder -Root $target -KeepUserFiles:$KeepUserFiles
            Write-Host "Удалена папка $target"
        }
        Remove-Item -LiteralPath $script:UninstallKey -Recurse -Force
        return $saved
    }
    finally {
        if ($locked) { $mutex.ReleaseMutex() }
        $mutex.Dispose()
    }
}

function ConvertTo-ProcessArguments {
    <#
    .SYNOPSIS
        Строка аргументов для ProcessStartInfo: кавычки и черты экранированы по правилам Windows
    #>
    param([Parameter(Mandatory)][string[]]$Arguments)
    $quoted = foreach ($argument in $Arguments) {
        if ($argument -and $argument -notmatch '[\s"]') { $argument; continue }
        $escaped = [regex]::Replace($argument, '(\\*)"', '$1$1\"')
        '"' + [regex]::Replace($escaped, '(\\+)$', '$1$1') + '"'
    }
    return @($quoted) -join ' '
}

Export-ModuleMember -Function Test-PathInside, Test-OctopusFolder, Test-OctopusClone, Resolve-OctopusInstallTarget,
    Test-OctopusHasData, Find-OctopusInstallation, Register-OctopusInstallation, Get-OctopusShortcutChoice, Get-OctopusUserFolders,
    Uninstall-Octopus, ConvertTo-ProcessArguments
