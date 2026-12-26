<#
.SYNOPSIS
    Окно установки, обновления и удаления «Осьминога»

.DESCRIPTION
    Окно только собирает ответы и показывает ход работы. Саму установку выполняет
    install-octopus.ps1, удаление — uninstall-octopus.ps1, каждый в отдельном процессе.
    Разметка лежит в setup-octopus.xaml. Пароль архива передаётся дочернему процессу через
    окружение и в журнал не попадает.

.PARAMETER Uninstall
    Сразу открыть удаление копии, из которой запущен скрипт.
#>
[CmdletBinding()]
param([switch]$Uninstall)

$ErrorActionPreference = 'Stop'

$WebUiUrl = 'http://127.0.0.1:3000'
$WindowTitle = 'Осьминог'
$PowerShellExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$RebootRequiredCode = 3010
$MinPassphraseLength = 12
$MaxLogChars = 200000
$PollMilliseconds = 250
# Сколько опросов после выхода процесса ждать остаток вывода
$DrainTicks = 4
# Сколько предупреждений установки показать на итоговой странице
$MaxWarnings = 6
$PageNames = 'PageExisting', 'PageFolder', 'PageBlocks', 'PageRemove', 'PageProgress', 'PageDone'

function Show-Page {
    <#
    .SYNOPSIS
        Показывает страницу и настраивает кнопки внизу окна
    #>
    param(
        [Parameter(Mandatory)][string]$Name,
        [string]$Next = '',
        [string]$Back = ''
    )
    $script:Page = $Name
    foreach ($page in $PageNames) {
        $ui[$page].Visibility = if ($page -eq $Name) { 'Visible' } else { 'Collapsed' }
    }
    foreach ($button in @{ Box = $ui.NextButton; Text = $Next }, @{ Box = $ui.BackButton; Text = $Back }) {
        $button.Box.Content = $button.Text
        $button.Box.Visibility = if ($button.Text) { 'Visible' } else { 'Collapsed' }
    }
    $ui.ErrorText.Text = ''
}

function Show-Existing {
    <#
    .SYNOPSIS
        Страница найденной установки: обновить или удалить
    #>
    $isSelf = $state.Existing -eq $SelfRoot
    $isClone = Test-OctopusClone -Path $state.Existing
    $ui.ExistingPath.Text = $state.Existing
    $ui.SideText.Text = 'Найдена установленная копия'
    if (-not $HasPackage -and $isSelf) {
        $ui.UpdateTitle.Text = 'Изменить и пересобрать'
        $ui.UpdateHint.Text = 'Поменять набор блоков и ярлыки и пересобрать стенд. Данные сохранятся.'
        $ui.UpdateButton.Content = 'Изменить'
    }
    else {
        $ui.UpdateTitle.Text = 'Обновить'
        $ui.UpdateHint.Text = if (-not $HasPackage) { 'Обновить эту копию можно только из распакованного установщика.' }
        elseif ($isClone) { 'Папка связана с git: новая версия придёт с сервера. Данные, настройки и свои правки сохранятся.' }
        else { 'Поставить новую версию поверх. Данные, настройки, копии и архивы сохранятся.' }
        $ui.UpdateButton.Content = 'Обновить'
        $ui.UpdateButton.IsEnabled = $HasPackage -and (-not $isClone -or (Test-OctopusGit))
    }
    Show-Page -Name PageExisting
}

function Show-Folder {
    <#
    .SYNOPSIS
        Страница папки и ярлыков; у обновления и клона папка уже известна
    #>
    $fixed = if ($state.Existing) { $state.Existing } elseif (-not $HasPackage) { $SelfRoot } else { '' }
    $ui.FolderBox.IsReadOnly = [bool]$fixed
    $ui.FolderButton.IsEnabled = -not $fixed
    if ($fixed) { $ui.FolderBox.Text = $fixed }
    elseif (-not $ui.FolderBox.Text) { $ui.FolderBox.Text = Join-Path $env:USERPROFILE 'octopus' }
    $ui.DockerPanel.Visibility = if (Test-OctopusDockerInstalled) { 'Collapsed' } else { 'Visible' }
    Update-GitPanel
    $ui.SideText.Text = 'Шаг 1 из 2'
    Show-Page -Name PageFolder -Next 'Далее' -Back $(if ($state.Existing) { 'Назад' })
}

function Update-GitPanel {
    <#
    .SYNOPSIS
        Связать папку с git или обновить уже связанную; без git на компьютере выбор закрыт

    .DESCRIPTION
        При пересборке клона из него самого обновление по умолчанию выключено: в нём могут
        идти правки кода.
    #>
    $hasGit = Test-OctopusGit
    $linked = $state.Existing -and (Test-OctopusClone -Path $state.Existing)
    $ui.GitCheck.Content = if ($linked) { 'Сначала получить новую версию кода' } else { 'Связать папку с репозиторием на GitHub' }
    $ui.GitHint.Text = if (-not $hasGit) { 'На компьютере нет git. Поставь его с git-scm.com, чтобы включить.' }
    elseif ($linked) { 'Свои коммиты и правки не перезаписываются: если они мешают, обновление остановится.' }
    else { 'Файлы не изменятся, а новые версии можно будет получать через git.' }
    if ($state.GitReady) { return }
    $state.GitReady = $true
    # Клон обновляется только через git: распаковать поверх него новую версию нельзя
    $ui.GitCheck.IsEnabled = $hasGit -and -not ($linked -and $HasPackage)
    $ui.GitCheck.IsChecked = $hasGit -and ($HasPackage -or -not $linked)
}

function Set-ShortcutChecks {
    <#
    .SYNOPSIS
        Отмечает ярлыки: у новой установки все, при обновлении только те, что уже есть
    #>
    $choice = if ($state.Existing) { Get-OctopusShortcutChoice -Root $state.Existing }
    else { @{ Desktop = $true; Programs = $true; Startup = $true } }
    $ui.DesktopCheck.IsChecked = $choice.Desktop
    $ui.StartMenuCheck.IsChecked = $choice.Programs
    $ui.AutostartCheck.IsChecked = $choice.Startup
}

function Update-FolderHint {
    <#
    .SYNOPSIS
        Показывает под полем, куда именно встанет «Осьминог» и сколько места на диске
    #>
    try {
        $target = Resolve-OctopusInstallTarget -Path $ui.FolderBox.Text
        $drive = New-Object System.IO.DriveInfo ([System.IO.Path]::GetPathRoot($target))
        $free = if ($drive.IsReady) { ' Свободно {0:N0} ГБ.' -f ($drive.AvailableFreeSpace / 1GB) } else { '' }
        $ui.FolderHint.Text = "Файлы программы лягут в $target.$free Данные хранит Docker Desktop на своём диске."
    }
    catch {
        $ui.FolderHint.Text = $_.Exception.Message
    }
}

function Show-Blocks {
    <#
    .SYNOPSIS
        Страница блоков; при обновлении отмечены блоки прошлой установки
    #>
    if ($ui.BlockList.Children.Count -eq 0) {
        foreach ($name in Get-OctopusBlockNames -Catalog $catalog) {
            $check = New-Object System.Windows.Controls.CheckBox
            $check.Tag = $name
            $check.Content = $catalog.blocks.$name.title
            $check.IsChecked = $true
            if ($name -eq 'development') {
                $check.Add_Click({ Update-CodePanel })
            }
            [void]$ui.BlockList.Children.Add($check)
        }
        if ($state.Existing) {
            $current = Get-OctopusSelectedBlocks -RepoRoot $state.Existing -Catalog $catalog
            $ui.BlockList.Children | ForEach-Object { $_.IsChecked = $current -contains $_.Tag }
        }
    }
    Update-CodePanel
    $ui.SideText.Text = 'Шаг 2 из 2'
    Show-Page -Name PageBlocks -Next 'Установить' -Back 'Назад'
}

function Update-CodePanel {
    <#
    .SYNOPSIS
        Папка с кодом нужна только «Разработке», у которой она ещё не задана
    #>
    $chosen = @(Get-CheckedBlocks) -contains 'development'
    $known = $state.Existing -and (Get-DotEnvValue -Path (Join-Path $state.Existing '.env') -Name 'CODE_ROOT_1')
    $ui.CodePanel.Visibility = if ($chosen -and -not $known) { 'Visible' } else { 'Collapsed' }
}

function Get-CheckedBlocks {
    <#
    .SYNOPSIS
        Имена отмеченных блоков
    #>
    return @($ui.BlockList.Children | Where-Object { $_.IsChecked } | ForEach-Object { $_.Tag })
}

function Show-Remove {
    <#
    .SYNOPSIS
        Страница удаления: что сотрётся и что можно сохранить
    #>
    $root = $state.Existing
    $clone = Test-OctopusClone -Path $root
    $items = @(
        '•  все данные: дневник, трекер, заметки, пароли и остальные разделы'
        '•  контейнеры и образы «Осьминога» в Docker'
        '•  ярлыки, автозапуск и ежедневная резервная копия'
    )
    $items += if ($clone) { "`nПапка с кодом останется: это клон репозитория." } else { '•  папка программы вместе с настройками' }
    $folders = @(Get-OctopusUserFolders -Root $root)
    $canKeep = -not $clone -and $folders.Count -gt 0
    # Копии могут лежать и вне установки, а пароль к ним удалится вместе с .env
    $hasPassphrase = -not $clone -and (Get-DotEnvValue -Path (Join-Path $root '.env') -Name 'BACKUP_PASSPHRASE')
    $ui.RemovePath.Text = $root
    $ui.RemoveList.Text = $items -join "`n"
    $ui.KeepText.Text = 'Сохранить копии, архивы и медиа, перенести их в соседнюю папку: ' + (@($folders | ForEach-Object { Split-Path -Leaf $_ }) -join ', ')
    $ui.KeepCheck.Visibility = if ($canKeep) { 'Visible' } else { 'Collapsed' }
    $ui.PassphrasePanel.Visibility = if ($hasPassphrase) { 'Visible' } else { 'Collapsed' }
    $ui.SideText.Text = 'Удаление'
    Show-Page -Name PageRemove -Next 'Удалить всё' -Back $(if ($Uninstall) { 'Отмена' } else { 'Назад' })
}

function Show-Done {
    <#
    .SYNOPSIS
        Итоговая страница: успех, ошибка или просьба перезагрузить компьютер
    #>
    param(
        [Parameter(Mandatory)][string]$Title,
        [Parameter(Mandatory)][string]$Text,
        [string]$Next = 'Закрыть',
        [string]$Back = '',
        [string]$PinShortcut = ''
    )
    $ui.DoneTitle.Text = $Title
    $ui.DoneText.Text = $Text
    $state.PinShortcut = $PinShortcut
    $ui.PinPanel.Visibility = if ($PinShortcut) { 'Visible' } else { 'Collapsed' }
    $ui.SideText.Text = ''
    Show-Page -Name PageDone -Next $Next -Back $Back
}

function Add-Log {
    <#
    .SYNOPSIS
        Дописывает текст в подробности и держит их размер в пределах
    #>
    param([Parameter(Mandatory)][AllowEmptyString()][string]$Text)
    if (-not $Text) { return }
    $ui.LogBox.AppendText($Text)
    if ($ui.LogBox.Text.Length -gt $MaxLogChars) {
        $ui.LogBox.Text = $ui.LogBox.Text.Substring($ui.LogBox.Text.Length - [int]($MaxLogChars / 2))
    }
    $ui.LogBox.ScrollToEnd()
}

function Read-StartLog {
    <#
    .SYNOPSIS
        Дочитывает журнал запуска стенда: вывод сборки Docker идёт только в него
    #>
    if (-not $run.LogPath -or -not (Test-Path -LiteralPath $run.LogPath)) { return }
    $stream = [System.IO.File]::Open($run.LogPath, 'Open', 'Read', 'ReadWrite, Delete')
    try {
        # Журнал стал короче — start-octopus.ps1 начал новый файл
        if ($stream.Length -lt $run.LogOffset) { $run.LogOffset = 0 }
        [void]$stream.Seek($run.LogOffset, 'Begin')
        $bytes = New-Object byte[] ($stream.Length - $run.LogOffset)
        $count = $stream.Read($bytes, 0, $bytes.Length)
        $run.LogOffset += $count
        $chars = New-Object char[] ($run.Decoder.GetCharCount($bytes, 0, $count))
        [void]$run.Decoder.GetChars($bytes, 0, $count, $chars, 0)
        Add-Log -Text (New-Object string (, $chars))
    }
    finally {
        $stream.Dispose()
    }
}

function Read-ChildOutput {
    <#
    .SYNOPSIS
        Забирает готовые строки процесса: «== …» — новый шаг, «Ошибка: …» — причина сбоя
    #>
    foreach ($reader in $run.Readers) {
        while ($reader.Task -and $reader.Task.IsCompleted) {
            $line = $reader.Task.Result
            if ($null -eq $line) { $reader.Task = $null; break }
            if ($line -match '^== (.+)$') { $ui.StepText.Text = $Matches[1] }
            elseif ($line -match '^Ошибка: (.+)$' -and -not $run.Error) { $run.Error = $Matches[1] }
            elseif ($line -match '^\s*внимание: (.+)$') { $run.Warnings += $Matches[1] }
            elseif ($line -match '^Копии и архивы сохранены в (.+)$') { $run.Saved = $Matches[1] }
            # Строки со временем start-octopus.ps1 пишет и в журнал, а его окно читает само
            if (-not $run.LogPath -or $line -notmatch '^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d ') { Add-Log -Text "$line`n" }
            $reader.Task = $reader.Stream.ReadLineAsync()
        }
    }
}

function Start-Work {
    <#
    .SYNOPSIS
        Запускает установку или удаление отдельным процессом и следит за ним по таймеру
    #>
    param(
        [Parameter(Mandatory)][string]$Title,
        [Parameter(Mandatory)][string]$Script,
        [Parameter(Mandatory)][string[]]$Arguments,
        [Parameter(Mandatory)][scriptblock]$OnFinish,
        [string]$Passphrase = '',
        [string]$LogPath = '',
        [switch]$CanStop
    )
    $info = New-Object System.Diagnostics.ProcessStartInfo
    $info.FileName = $PowerShellExe
    $info.Arguments = ConvertTo-ProcessArguments -Arguments (@(
            '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $PSScriptRoot $Script), '-Yes', '-ForWindow') + $Arguments)
    $info.WorkingDirectory = $env:SystemRoot
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardInput = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $info.StandardOutputEncoding = New-Object System.Text.UTF8Encoding($false)
    $info.StandardErrorEncoding = $info.StandardOutputEncoding
    if ($Passphrase) { $info.EnvironmentVariables['EXPORT_PASSPHRASE'] = $Passphrase }

    $ui.LogBox.Clear()
    $ui.ProgressTitle.Text = $Title
    $ui.StepText.Text = 'Подготовка'
    $ui.SideText.Text = $Title
    Show-Page -Name PageProgress

    $process = [System.Diagnostics.Process]::Start($info)
    # Закрытый ввод: дочерние скрипты не зависнут на вопросе, которого не видно
    $process.StandardInput.Close()
    $script:run = @{
        Process   = $process
        Readers   = @(foreach ($stream in $process.StandardOutput, $process.StandardError) {
                @{ Stream = $stream; Task = $stream.ReadLineAsync() }
            })
        Started   = Get-Date
        LogPath   = $LogPath
        LogOffset = if ($LogPath -and (Test-Path -LiteralPath $LogPath)) { (Get-Item -LiteralPath $LogPath).Length } else { 0 }
        Decoder   = [System.Text.Encoding]::UTF8.GetDecoder()
        Drain     = $DrainTicks
        Error     = ''
        Saved     = ''
        Warnings  = @()
        CanStop   = [bool]$CanStop
        OnFinish  = $OnFinish
    }
    $timer.Start()
}

function Watch-Work {
    <#
    .SYNOPSIS
        Один опрос процесса: вывод, время и завершение
    #>
    Read-ChildOutput
    Read-StartLog
    $elapsed = (Get-Date) - $run.Started
    $ui.ElapsedText.Text = 'Прошло {0}:{1:00}. Первая сборка может занять 10–30 минут.' -f [Math]::Floor($elapsed.TotalMinutes), $elapsed.Seconds
    if (-not $run.CanStop) {
        $ui.ElapsedText.Text = 'Прошло {0}:{1:00}' -f [Math]::Floor($elapsed.TotalMinutes), $elapsed.Seconds
    }
    if (-not $run.Process.HasExited) { return }
    # Остаток вывода приходит чуть позже выхода. Конца потока не ждём: его могут
    # удерживать унаследовавшие вывод процессы
    if ($run.Drain -gt 0) { $run.Drain--; return }
    $timer.Stop()
    $finished = $run
    $script:run = $null
    & $finished.OnFinish $finished
}

function Get-FailureText {
    <#
    .SYNOPSIS
        Причина сбоя с последними строками подробностей
    #>
    param([Parameter(Mandatory)]$Finished)
    $reason = if ($Finished.Error) { $Finished.Error } else { "Код завершения $($Finished.Process.ExitCode)" }
    $tail = @($ui.LogBox.Text -split "`r?`n" | Where-Object { $_.Trim() } | Select-Object -Last 8) -join "`n"
    return "$reason`n`nПоследние строки:`n$tail"
}

function Start-Install {
    <#
    .SYNOPSIS
        Проверяет ответы и запускает установку
    #>
    $blocks = @(Get-CheckedBlocks)
    if ($blocks.Count -eq 0) { throw 'Отметь хотя бы один блок' }
    $target = $ui.FolderBox.Text
    $arguments = @('-InstallDir', $target, '-Blocks', ($blocks -join ','))
    if ($ui.CodePanel.Visibility -eq 'Visible' -and $ui.CodeBox.Text.Trim()) {
        if (-not (Test-Path -LiteralPath $ui.CodeBox.Text.Trim() -PathType Container)) { throw 'Папки с репозиториями нет на диске' }
        $arguments += '-CodeRoot', $ui.CodeBox.Text.Trim()
    }
    $passphrase = ''
    $archive = $ui.ArchiveBox.Text.Trim()
    if ($archive) {
        if (-not (Test-Path -LiteralPath $archive -PathType Leaf)) { throw 'Файла архива нет на диске' }
        $passphrase = $ui.PasswordBox.Password
        if ($passphrase.Length -lt $MinPassphraseLength) { throw "Введи пароль архива: в нём не меньше $MinPassphraseLength символов" }
        $arguments += '-DataArchive', $archive
    }
    else {
        $arguments += '-SkipData'
    }
    if ($ui.GitCheck.IsChecked) { $arguments += '-Git' }
    if (-not $ui.DesktopCheck.IsChecked) { $arguments += '-NoDesktop' }
    if (-not $ui.StartMenuCheck.IsChecked) { $arguments += '-NoStartMenu' }
    if (-not $ui.AutostartCheck.IsChecked) { $arguments += '-NoAutostart' }
    if ($ui.DockerCheck.IsChecked) { $arguments += '-InstallDocker' }
    $work = @{
        Title      = 'Установка'
        Script     = 'install-octopus.ps1'
        Arguments  = $arguments
        Passphrase = $passphrase
        LogPath    = Join-Path $target '.local\logs\start-octopus.log'
        CanStop    = $true
        OnFinish   = { param($Finished) Complete-Install -Finished $Finished }
    }
    Start-Work @work
}

function Complete-Install {
    <#
    .SYNOPSIS
        Итог установки по коду завершения
    #>
    param([Parameter(Mandatory)]$Finished)
    $code = $Finished.Process.ExitCode
    if ($code -eq $RebootRequiredCode) {
        Show-Done -Title 'Перезагрузи компьютер' -Text 'Docker Desktop установлен. После перезагрузки открой его, прими условия и снова запусти install.cmd — установка продолжится.'
        return
    }
    if ($code -ne 0) {
        Show-Done -Title 'Установить не получилось' -Text (Get-FailureText -Finished $Finished) -Back 'Попробовать снова'
        return
    }
    $folder = if ($ui.StartMenuCheck.IsChecked) { 'Programs' } elseif ($ui.DesktopCheck.IsChecked) { 'Desktop' } else { '' }
    $shortcut = if ($folder) { Join-Path ([Environment]::GetFolderPath($folder)) 'Осьминог.lnk' } else { '' }
    $text = "«Осьминог» установлен в $($ui.FolderBox.Text) и уже работает."
    if ($Finished.Warnings.Count -gt 0) {
        $shown = @($Finished.Warnings | Select-Object -First $MaxWarnings)
        $text += "`n`nОбрати внимание:`n•  " + ($shown -join "`n•  ")
        $rest = $Finished.Warnings.Count - $shown.Count
        if ($rest -gt 0) { $text += "`n•  и ещё $rest" }
    }
    Show-Done -Title 'Готово' -Text $text -Next 'Открыть «Осьминога»' -Back 'Закрыть' -PinShortcut $shortcut
    $state.OpenOnNext = $true
}

function Start-Remove {
    <#
    .SYNOPSIS
        Спрашивает подтверждение и запускает удаление
    #>
    $question = "Удалить «Осьминога» и все его данные?`n`n$($state.Existing)`n`nОтменить это нельзя."
    $answer = [System.Windows.MessageBox]::Show($window, $question, $WindowTitle, 'YesNo', 'Warning', 'No')
    if ($answer -ne 'Yes') { return }
    $arguments = @('-InstallDir', $state.Existing)
    if (-not $ui.KeepCheck.IsChecked) { $arguments += '-RemoveUserFiles' }
    Start-Work -Title 'Удаление' -Script 'uninstall-octopus.ps1' -Arguments $arguments -OnFinish {
        param($Finished) Complete-Remove -Finished $Finished
    }
}

function Complete-Remove {
    <#
    .SYNOPSIS
        Итог удаления; из установщика можно сразу поставить «Осьминога» заново
    #>
    param([Parameter(Mandatory)]$Finished)
    if ($Finished.Process.ExitCode -ne 0) {
        Show-Done -Title 'Удалить не получилось' -Text (Get-FailureText -Finished $Finished) -Back 'Попробовать снова'
        $state.Retry = 'Remove'
        return
    }
    $text = '«Осьминог» и его данные удалены.'
    if ($Finished.Saved) { $text += "`n`nКопии и архивы лежат в $($Finished.Saved)." }
    $text += "`n`nЕсли значок закреплён на панели задач, открепи его правой кнопкой мыши."
    $state.Existing = ''
    $state.GitReady = $false
    $ui.FolderBox.Text = ''
    $ui.BlockList.Children.Clear()
    Set-ShortcutChecks
    $state.Retry = ''
    Show-Done -Title 'Удалено' -Text $text -Back $(if ($HasPackage) { 'Установить заново' })
}

function Select-Folder {
    <#
    .SYNOPSIS
        Обычное окно Проводника для выбора папки; пустая строка, если выбор отменён
    #>
    param([Parameter(Mandatory)][string]$Title, [string]$Initial = '')
    if (-not ('Octopus.FolderPicker' -as [type])) {
        # В .NET Framework есть только старое дерево папок, поэтому окно вызывается через COM
        Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
namespace Octopus {
  [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItem {
    void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
    void GetParent(out IShellItem item);
    void GetDisplayName(uint kind, [MarshalAs(UnmanagedType.LPWStr)] out string name);
  }
  [ComImport, Guid("42F85136-DB7E-439C-85F1-E4075D135FC8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFileDialog {
    [PreserveSig] int Show(IntPtr owner);
    void SetFileTypes(uint count, IntPtr types);
    void SetFileTypeIndex(uint index);
    void GetFileTypeIndex(out uint index);
    void Advise(IntPtr events, out uint cookie);
    void Unadvise(uint cookie);
    void SetOptions(uint options);
    void GetOptions(out uint options);
    void SetDefaultFolder(IShellItem item);
    void SetFolder(IShellItem item);
    void GetFolder(out IShellItem item);
    void GetCurrentSelection(out IShellItem item);
    void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string name);
    void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string name);
    void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
    void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string text);
    void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string label);
    void GetResult(out IShellItem item);
  }
  [ComImport, Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")] class FileOpenDialog { }
  public static class FolderPicker {
    const uint PickFolders = 0x20, FileSystemOnly = 0x40, FileSystemPath = 0x80058000;
    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
    static extern void SHCreateItemFromParsingName(string path, IntPtr pbc, ref Guid riid, out IShellItem item);
    public static string Pick(IntPtr owner, string title, string initial) {
      var dialog = (IFileDialog)new FileOpenDialog();
      try {
        uint options;
        dialog.GetOptions(out options);
        dialog.SetOptions(options | PickFolders | FileSystemOnly);
        dialog.SetTitle(title);
        if (!string.IsNullOrEmpty(initial)) {
          var id = typeof(IShellItem).GUID;
          IShellItem start;
          SHCreateItemFromParsingName(initial, IntPtr.Zero, ref id, out start);
          dialog.SetFolder(start);
        }
        if (dialog.Show(owner) != 0) return "";
        IShellItem result;
        string path;
        dialog.GetResult(out result);
        result.GetDisplayName(FileSystemPath, out path);
        return path;
      } finally { Marshal.ReleaseComObject(dialog); }
    }
  }
}
"@
    }
    # Начальная папка может ещё не существовать: открывается ближайшая существующая
    while ($Initial -and -not (Test-Path -LiteralPath $Initial -PathType Container)) {
        $Initial = Split-Path -Parent $Initial
    }
    $owner = (New-Object System.Windows.Interop.WindowInteropHelper $window).Handle
    return [Octopus.FolderPicker]::Pick($owner, $Title, $Initial)
}

function Select-Archive {
    <#
    .SYNOPSIS
        Выбор архива экспорта; пустая строка, если выбор отменён
    #>
    $dialog = New-Object Microsoft.Win32.OpenFileDialog
    $dialog.Title = 'Архив данных «Осьминога»'
    $dialog.Filter = 'Архив «Осьминога» (*.cexp)|*.cexp'
    if ($dialog.ShowDialog($window)) { return $dialog.FileName }
    return ''
}

function Invoke-Safely {
    <#
    .SYNOPSIS
        Выполняет действие кнопки, а ошибку показывает внизу окна
    #>
    param([Parameter(Mandatory)][scriptblock]$Action)
    $ui.ErrorText.Text = ''
    try { & $Action }
    catch { $ui.ErrorText.Text = $_.Exception.Message }
}

function Invoke-Next {
    <#
    .SYNOPSIS
        Основная кнопка текущей страницы
    #>
    switch ($script:Page) {
        'PageFolder' {
            $ui.FolderBox.Text = Resolve-OctopusInstallTarget -Path $ui.FolderBox.Text
            if ($ui.DockerPanel.Visibility -eq 'Visible' -and -not $ui.DockerCheck.IsChecked) {
                throw 'Без Docker Desktop «Осьминог» не запустится: отметь его установку'
            }
            Show-Blocks
        }
        'PageBlocks' { Start-Install }
        'PageRemove' { Start-Remove }
        'PageDone' {
            if ($state.OpenOnNext) { Start-Process $WebUiUrl }
            $window.Close()
        }
    }
}

function Invoke-Back {
    <#
    .SYNOPSIS
        Вторая кнопка текущей страницы
    #>
    switch ($script:Page) {
        'PageFolder' { Show-Existing }
        'PageBlocks' { Show-Folder }
        'PageRemove' { if ($Uninstall) { $window.Close() } else { Show-Existing } }
        'PageDone' {
            if ($state.OpenOnNext) { $window.Close() }
            elseif ($state.Retry -eq 'Remove') { $state.Retry = ''; Show-Remove }
            else { Show-Folder }
        }
    }
}

function Confirm-Close {
    <#
    .SYNOPSIS
        Не даёт закрыть окно во время удаления и спрашивает, прервать ли установку
    #>
    param([Parameter(Mandatory)]$CloseArgs)
    if (-not $script:run) { return }
    if (-not $run.CanStop) {
        $CloseArgs.Cancel = $true
        return
    }
    $answer = [System.Windows.MessageBox]::Show($window, 'Прервать установку? Её можно будет запустить снова.', $WindowTitle, 'YesNo', 'Question', 'No')
    if ($answer -ne 'Yes') {
        $CloseArgs.Cancel = $true
        return
    }
    # Пока открыт вопрос, таймер работает и установка могла закончиться
    if ($script:run) {
        $timer.Stop()
        & taskkill.exe /T /F /PID $run.Process.Id | Out-Null
    }
}

try {
    Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase
    # OctopusSetup сам подключает остальные модули, поэтому идёт первым
    Import-Module (Join-Path $PSScriptRoot 'OctopusSetup.psm1') -Force
    Import-Module (Join-Path $PSScriptRoot 'OctopusDocker.psm1') -Force
    Import-Module (Join-Path $PSScriptRoot 'OctopusBlocks.psm1') -Force
    Import-Module (Join-Path $PSScriptRoot 'OctopusGit.psm1') -Force
    # Рабочий каталог внутри установки не дал бы её удалить
    Set-Location -LiteralPath $env:SystemRoot
    [Environment]::CurrentDirectory = $env:SystemRoot

    $HasPackage = Test-Path -LiteralPath (Join-Path $PSScriptRoot 'app.zip')
    $SelfRoot = if ($HasPackage) { '' } else { [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..')) }
    $catalog = Get-OctopusBlockCatalog
    $state = @{
        Existing    = if ($Uninstall) { $SelfRoot } else { Find-OctopusInstallation }
        PinShortcut = ''
        OpenOnNext  = $false
        Retry       = ''
        GitReady    = $false
    }
    $run = $null

    $reader = [System.Xml.XmlReader]::Create((Join-Path $PSScriptRoot 'setup-octopus.xaml'))
    try { $window = [System.Windows.Markup.XamlReader]::Load($reader) } finally { $reader.Dispose() }
    $ui = @{}
    foreach ($match in Select-String -LiteralPath (Join-Path $PSScriptRoot 'setup-octopus.xaml') -Pattern 'x:Name="(\w+)"' -AllMatches) {
        foreach ($name in $match.Matches) {
            $ui[$name.Groups[1].Value] = $window.FindName($name.Groups[1].Value)
        }
    }

    # Файл иконки читается целиком, чтобы окно не держало его открытым при удалении папки
    $iconBytes = New-Object System.IO.MemoryStream (, [System.IO.File]::ReadAllBytes((Join-Path $PSScriptRoot 'octopus.ico')))
    $icon = New-Object System.Windows.Media.Imaging.IconBitmapDecoder $iconBytes, 'None', 'OnLoad'
    $window.Icon = $icon.Frames | Sort-Object PixelWidth | Where-Object { $_.PixelWidth -ge 32 } | Select-Object -First 1
    $ui.Logo.Source = $icon.Frames | Sort-Object PixelWidth | Select-Object -Last 1

    $timer = New-Object System.Windows.Threading.DispatcherTimer
    $timer.Interval = [TimeSpan]::FromMilliseconds($PollMilliseconds)
    $timer.Add_Tick({ Watch-Work })

    $ui.NextButton.Add_Click({ Invoke-Safely { Invoke-Next } })
    $ui.BackButton.Add_Click({ Invoke-Safely { Invoke-Back } })
    $ui.UpdateButton.Add_Click({ Invoke-Safely { Show-Folder } })
    $ui.GoRemoveButton.Add_Click({ Invoke-Safely { Show-Remove } })
    $ui.FolderBox.Add_TextChanged({ Update-FolderHint })
    $ui.FolderButton.Add_Click({ Invoke-Safely {
                $folder = Select-Folder -Title 'Куда установить «Осьминога»' -Initial $ui.FolderBox.Text
                if ($folder) { $ui.FolderBox.Text = Resolve-OctopusInstallTarget -Path $folder }
            } })
    $ui.CodeButton.Add_Click({ Invoke-Safely {
                $folder = Select-Folder -Title 'Папка с репозиториями' -Initial $ui.CodeBox.Text
                if ($folder) { $ui.CodeBox.Text = $folder }
            } })
    $ui.ArchiveButton.Add_Click({ Invoke-Safely {
                $archive = Select-Archive
                if ($archive) { $ui.ArchiveBox.Text = $archive }
            } })
    $ui.ArchiveBox.Add_TextChanged({
            $ui.PasswordPanel.Visibility = if ($ui.ArchiveBox.Text.Trim()) { 'Visible' } else { 'Collapsed' }
        })
    $ui.AllButton.Add_Click({ $ui.BlockList.Children | ForEach-Object { $_.IsChecked = $true }; Update-CodePanel })
    $ui.NoneButton.Add_Click({ $ui.BlockList.Children | ForEach-Object { $_.IsChecked = $false }; Update-CodePanel })
    $ui.CopyPassphraseButton.Add_Click({ Invoke-Safely {
                [System.Windows.Clipboard]::SetText((Get-DotEnvValue -Path (Join-Path $state.Existing '.env') -Name 'BACKUP_PASSPHRASE'))
                $ui.CopyPassphraseButton.Content = 'Пароль скопирован'
            } })
    $ui.PinButton.Add_Click({ Invoke-Safely { Start-Process explorer.exe "/select,`"$($state.PinShortcut)`"" } })
    $window.Add_Closing({ Confirm-Close -CloseArgs $_ })

    $bundled = Get-ChildItem -Path (Join-Path $PSScriptRoot 'data') -Filter '*.cexp' -File -ErrorAction SilentlyContinue | Sort-Object Name | Select-Object -Last 1
    if ($bundled) { $ui.ArchiveBox.Text = $bundled.FullName }

    Set-ShortcutChecks
    if ($Uninstall) { $window.Title = 'Удаление «Осьминога»'; Show-Remove }
    elseif ($state.Existing) { Show-Existing }
    else { Show-Folder }
    [void]$window.ShowDialog()
}
catch {
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.MessageBox]::Show(
        "$($_.Exception.Message)`n`nРаспакуй установщик заново целиком и запусти install.cmd.",
        $WindowTitle, 'OK', 'Error') | Out-Null
    exit 1
}
