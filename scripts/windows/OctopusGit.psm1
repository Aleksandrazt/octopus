<#
.SYNOPSIS
    Связь папки «Осьминога» с git: подключение установленной копии и обновление клона

.DESCRIPTION
    Установщик несёт код без истории git. Модуль превращает такую папку в обычный клон, не
    меняя в ней ни одного файла: история берётся с сервера, а за основу — тот коммит, из
    которого собран установщик.
#>

$ErrorActionPreference = 'Stop'

$script:DefaultRemote = 'https://github.com/Aleksandrazt/octopus.git'
$script:DefaultBranch = 'main'
$script:CommitPattern = '^[0-9a-f]{40}$'
$script:CommitLength = 40
# Коммит установленного кода: по нему папку можно связать с git и позже
$script:CommitFile = '.local\installed-commit'

function Test-OctopusGit {
    <#
    .SYNOPSIS
        Есть ли на компьютере git
    #>
    return [bool](Get-Command git -ErrorAction SilentlyContinue)
}

function Invoke-Git {
    <#
    .SYNOPSIS
        Выполняет git в папке и возвращает строки вывода; ошибка git останавливает работу
    #>
    param(
        [Parameter(Mandatory)][string]$Root,
        [Parameter(Mandatory)][string[]]$Arguments,
        [Parameter(Mandatory)][string]$Failure
    )
    $previous = $env:GIT_TERMINAL_PROMPT
    # Вопрос о пароле в скрытом окне никто не увидит, и установка зависла бы
    $env:GIT_TERMINAL_PROMPT = '0'
    try { $lines = @(& git -C $Root @Arguments) }
    finally { $env:GIT_TERMINAL_PROMPT = $previous }
    if ($LASTEXITCODE -ne 0) {
        throw "$Failure (git $($Arguments[0]), код $LASTEXITCODE)"
    }
    return $lines
}

function Get-OctopusArchiveCommit {
    <#
    .SYNOPSIS
        Коммит, из которого собран app.zip: git archive пишет его в комментарий zip
    #>
    param([Parameter(Mandatory)][string]$Path)
    $stream = [System.IO.File]::OpenRead($Path)
    try {
        if ($stream.Length -lt $script:CommitLength) { return '' }
        [void]$stream.Seek(-$script:CommitLength, 'End')
        $bytes = New-Object byte[] $script:CommitLength
        [void]$stream.Read($bytes, 0, $bytes.Length)
    }
    finally {
        $stream.Dispose()
    }
    $commit = [System.Text.Encoding]::ASCII.GetString($bytes)
    if ($commit -cmatch $script:CommitPattern) { return $commit }
    return ''
}

function Save-OctopusCommit {
    <#
    .SYNOPSIS
        Запоминает в папке установки коммит её кода
    #>
    param(
        [Parameter(Mandatory)][string]$Root,
        [Parameter(Mandatory)][AllowEmptyString()][string]$Commit
    )
    $file = Join-Path $Root $script:CommitFile
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $file) | Out-Null
    [System.IO.File]::WriteAllText($file, $Commit)
}

function Get-SavedCommit {
    <#
    .SYNOPSIS
        Коммит установленного кода или пустая строка
    #>
    param([Parameter(Mandatory)][string]$Root)
    $file = Join-Path $Root $script:CommitFile
    if (-not (Test-Path -LiteralPath $file)) { return '' }
    $commit = [System.IO.File]::ReadAllText($file).Trim()
    if ($commit -cmatch $script:CommitPattern) { return $commit }
    return ''
}

function Test-CommitInBranch {
    <#
    .SYNOPSIS
        Есть ли коммит в истории ветки сервера
    #>
    param(
        [Parameter(Mandatory)][string]$Root,
        [Parameter(Mandatory)][AllowEmptyString()][string]$Commit,
        [Parameter(Mandatory)][string]$Branch
    )
    if (-not $Commit) { return $false }
    $known = & git -C $Root rev-list $Branch
    return $known -contains $Commit
}

function Connect-OctopusRepository {
    <#
    .SYNOPSIS
        Делает из установленной папки клон репозитория, не меняя её файлов

    .DESCRIPTION
        Ветка main встаёт на коммит установленного кода. Если такого коммита на сервере нет,
        она встаёт на main сервера, а отличия видны как незакоммиченные изменения. При сбое
        созданный каталог .git удаляется, и папка остаётся обычной установкой.

    .OUTPUTS
        Объект: Commit — на каком коммите папка, Known — найден ли её коммит на сервере,
        Changes — сколько файлов отличается, Behind — сколько коммитов есть новее
    #>
    param(
        [Parameter(Mandatory)][string]$Root,
        [string]$Remote = $script:DefaultRemote
    )
    if (-not (Test-OctopusGit)) {
        throw 'На компьютере нет git. Поставь его с git-scm.com и повтори'
    }
    $gitDir = Join-Path $Root '.git'
    if (Test-Path -LiteralPath $gitDir) {
        throw "Папка $Root уже связана с git"
    }
    $upstream = "origin/$($script:DefaultBranch)"
    try {
        [void](Invoke-Git -Root $Root -Failure 'Не удалось создать репозиторий' -Arguments @('init', '--quiet', "--initial-branch=$($script:DefaultBranch)"))
        # В app.zip переводы строк Windows, как в рабочей копии с этой настройкой
        [void](Invoke-Git -Root $Root -Failure 'Не удалось настроить репозиторий' -Arguments @('config', 'core.autocrlf', 'true'))
        [void](Invoke-Git -Root $Root -Failure 'Не удалось добавить сервер' -Arguments @('remote', 'add', 'origin', $Remote))
        [void](Invoke-Git -Root $Root -Failure "Не удалось получить код с $Remote" -Arguments @('fetch', '--quiet', 'origin'))
        $saved = Get-SavedCommit -Root $Root
        $known = Test-CommitInBranch -Root $Root -Commit $saved -Branch $upstream
        $base = if ($known) { $saved } else { $upstream }
        [void](Invoke-Git -Root $Root -Failure 'Не удалось выбрать коммит' -Arguments @('update-ref', "refs/heads/$($script:DefaultBranch)", $base))
        # Обновляется только индекс: файлы папки остаются как есть
        [void](Invoke-Git -Root $Root -Failure 'Не удалось сверить файлы' -Arguments @('reset', '--quiet', '--mixed'))
        [void](Invoke-Git -Root $Root -Failure 'Не удалось связать ветку' -Arguments @('branch', '--quiet', "--set-upstream-to=$upstream"))
        return [pscustomobject]@{
            Commit  = [string](Invoke-Git -Root $Root -Failure 'Не удалось прочитать коммит' -Arguments @('rev-parse', '--short', 'HEAD'))
            Known   = $known
            Changes = @(Invoke-Git -Root $Root -Failure 'Не удалось сверить файлы' -Arguments @('status', '--porcelain')).Count
            Behind  = [int](Invoke-Git -Root $Root -Failure 'Не удалось сравнить версии' -Arguments @('rev-list', '--count', "HEAD..$upstream") | Select-Object -First 1)
        }
    }
    catch {
        if (Test-Path -LiteralPath $gitDir) { Remove-Item -LiteralPath $gitDir -Recurse -Force }
        throw
    }
}

function Update-OctopusRepository {
    <#
    .SYNOPSIS
        Получает новую версию клона; свои коммиты и правки не перезаписывает

    .OUTPUTS
        Короткий хеш коммита после обновления
    #>
    param([Parameter(Mandatory)][string]$Root)
    if (-not (Test-OctopusGit)) {
        throw 'На компьютере нет git. Поставь его с git-scm.com и повтори'
    }
    $branch = [string](& git -C $Root branch --show-current)
    $upstream = if ($branch) { [string](& git -C $Root for-each-ref '--format=%(upstream:short)' "refs/heads/$branch") } else { '' }
    if (-not $upstream) {
        throw "Ветка «$branch» в $Root не связана с сервером, обновлять её неоткуда. Переключись на $($script:DefaultBranch) или обнови код вручную"
    }
    [void](Invoke-Git -Root $Root -Failure 'Не удалось получить обновления с сервера' -Arguments @('fetch', '--quiet'))
    [void](Invoke-Git -Root $Root -Failure "Ветку «$branch» нельзя обновить без слияния: в ней есть свои коммиты или правки в тех же файлах. Код не изменён" -Arguments @('merge', '--quiet', '--ff-only', $upstream))
    return [string](Invoke-Git -Root $Root -Failure 'Не удалось прочитать коммит' -Arguments @('rev-parse', '--short', 'HEAD'))
}

Export-ModuleMember -Function Test-OctopusGit, Get-OctopusArchiveCommit, Save-OctopusCommit,
    Connect-OctopusRepository, Update-OctopusRepository
