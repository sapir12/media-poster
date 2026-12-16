# Media Poster uninstaller (DESIGN 19.3). Start menu > Uninstall Media Poster runs this file.
# It removes the 4 tasks, the 2 shortcuts and the program folder. It asks before it deletes the home
# folder (settings, database, tokens) and the media folder; the default answer keeps both.
# Deleted folders go to the Recycle Bin.
#
# ASCII only and no PowerShell 7 syntax (Windows PowerShell 5.1; also works with "irm | iex").
# Options as parameters, or environment variables when piped to iex:
#   -InstallRoot <dir>  MEDIA_POSTER_INSTALL_ROOT  instead of %LOCALAPPDATA% (default: found from this file's folder)
#   -DryRun             MEDIA_POSTER_DRY_RUN=1     print every action, change nothing
#   -NoTasks            MEDIA_POSTER_NO_TASKS=1    do not look at Task Scheduler
#   -NoShortcuts        MEDIA_POSTER_NO_SHORTCUTS=1  leave the Start menu alone
#   -KeepData           MEDIA_POSTER_KEEP_DATA=1   keep home and media, ask nothing
#   -DeleteHome         (no variable)              delete the home folder without asking
#   -DeleteMedia        (no variable)              delete the media folder without asking
[CmdletBinding()]
param(
  [string]$InstallRoot = '',
  [switch]$DryRun,
  [switch]$NoTasks,
  [switch]$NoShortcuts,
  [switch]$KeepData,
  [switch]$DeleteHome,
  [switch]$DeleteMedia
)

$mediaPosterUninstallOk = & {
  param($P, $ScriptDir)
  Set-StrictMode -Version 2.0
  $ErrorActionPreference = 'Stop'
  # Windows PowerShell 5.x started from a PowerShell 7 process (CI shell, Windows Terminal, a tool) inherits
  # PowerShell 7's PSModulePath and then loads 7's modules: Get-FileHash, CIM and task cmdlets go missing.
  # So this process gets the module path a fresh 5.1 would have; the old value is restored at the end.
  $savedModulePath = $env:PSModulePath
  if ($PSVersionTable.PSVersion.Major -lt 6) {
    $parts = @()
    $docs = [Environment]::GetFolderPath('MyDocuments')
    if ($docs) { $parts += (Join-Path $docs 'WindowsPowerShell\Modules') }
    $machine = [Environment]::GetEnvironmentVariable('PSModulePath', 'Machine')
    if ($machine) { $parts += ([Environment]::ExpandEnvironmentVariables($machine) -split ';') }
    $parts += (Join-Path $PSHOME 'Modules')
    $seen = @{}
    $clean = @()
    foreach ($d in $parts) {
      if (-not $d -or $d -match '\\PowerShell\\|microsoft\.powershell_') { continue }
      $key = $d.TrimEnd('\').ToLowerInvariant()
      if ($seen.ContainsKey($key)) { continue }
      $seen[$key] = $true
      $clean += $d
    }
    $env:PSModulePath = $clean -join ';'
    Get-Module | Where-Object { $_.Path -and $_.Name -like 'Microsoft.PowerShell.*' -and
      -not $_.Path.StartsWith($PSHOME, [StringComparison]::OrdinalIgnoreCase) } | Remove-Module -Force
  }

  $TASKS = @('Media Poster - serve', 'Media Poster - plan', 'Media Poster - publish', 'Media Poster - refresh-tokens')

  function Has-Param($name) { return ($null -ne $P -and $P.ContainsKey($name) -and $P[$name]) }
  function Opt-Flag($name, $envName) {
    if (Has-Param $name) { return $true }
    if (-not $envName) { return $false }
    $v = [Environment]::GetEnvironmentVariable($envName)
    return ($v -eq '1' -or $v -eq 'true' -or $v -eq 'yes')
  }
  $root = ''
  if (Has-Param 'InstallRoot') { $root = [string]$P['InstallRoot'] }
  elseif ($env:MEDIA_POSTER_INSTALL_ROOT) { $root = $env:MEDIA_POSTER_INSTALL_ROOT.Trim() }
  $o = @{
    DryRun = Opt-Flag 'DryRun' 'MEDIA_POSTER_DRY_RUN'
    NoTasks = Opt-Flag 'NoTasks' 'MEDIA_POSTER_NO_TASKS'
    NoShortcuts = Opt-Flag 'NoShortcuts' 'MEDIA_POSTER_NO_SHORTCUTS'
    KeepData = Opt-Flag 'KeepData' 'MEDIA_POSTER_KEEP_DATA'
    DeleteHome = Opt-Flag 'DeleteHome' ''
    DeleteMedia = Opt-Flag 'DeleteMedia' ''
  }

  function Say($text) { Write-Host $text }
  function Warn($text) { Write-Host "! $text" -ForegroundColor Yellow }
  function Act($text, [scriptblock]$do) {
    if ($o.DryRun) { Write-Host "[dry-run] $text"; return }
    Write-Host "- $text"
    & $do
  }

  function Get-AppProcesses($dir) {
    $needle = ($dir.TrimEnd('\') + '\').ToLowerInvariant()
    @(Get-CimInstance Win32_Process -Filter "Name='node.exe' OR Name='conhost.exe'" |
      Where-Object { $_.CommandLine -and $_.CommandLine.ToLowerInvariant().Contains($needle) })
  }

  # settings.yaml paths.media (plain, 'single' or "double" quoted); relative to the home folder.
  function Media-Folder($homeDir) {
    $f = Join-Path $homeDir 'settings.yaml'
    $value = './media'
    if (Test-Path -LiteralPath $f) {
      $inPaths = $false
      foreach ($line in [IO.File]::ReadAllLines($f)) {
        if ($line -match '^paths:\s*$') { $inPaths = $true; continue }
        if ($line -match '^\S') { $inPaths = $false }
        if ($inPaths -and $line -match '^\s+media:\s*(.+?)\s*$') {
          $v = $Matches[1]
          if ($v -match "^'(.*)'$") { $v = $Matches[1].Replace("''", "'") }
          elseif ($v -match '^"(.*)"$') { $v = $Matches[1].Replace('\\', '\') }
          else { $v = ($v -replace '\s+#.*$', '') }
          $value = $v
        }
      }
    }
    if ([IO.Path]::IsPathRooted($value)) { return [IO.Path]::GetFullPath($value) }
    return [IO.Path]::GetFullPath((Join-Path $homeDir $value))
  }

  function Ask($question) {
    $answer = Read-Host "$question [y/N]"
    return ($answer -match '^\s*(y|yes)\s*$')
  }

  function Recycle($dir) {
    Add-Type -AssemblyName Microsoft.VisualBasic
    [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($dir,
      [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs,
      [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin)
  }

  function Main {
    if ($root) {
      if (-not [IO.Path]::IsPathRooted($root)) { throw "InstallRoot must be a full path: $root" }
      $base = [IO.Path]::GetFullPath($root)
    } elseif ($ScriptDir -and $ScriptDir.TrimEnd('\') -match '^(.+)\\Programs\\MediaPoster$') {
      # Run from <base>\Programs\MediaPoster\uninstall.ps1 (the Start menu shortcut).
      $base = $Matches[1]
    } else {
      $base = $env:LOCALAPPDATA
    }
    $prog = Join-Path $base 'Programs\MediaPoster'
    $app = Join-Path $prog 'app'
    $homeDir = Join-Path $base 'MediaPoster'
    $media = Media-Folder $homeDir

    Say 'Media Poster uninstaller'
    Say "Program: $prog"
    Say "Home:    $homeDir"
    Say "Media:   $media"

    # 1. Stop the app (only processes whose command line points into this app folder).
    foreach ($p in (Get-AppProcesses $app)) {
      Act "stop $($p.Name) (PID $($p.ProcessId))" {
        Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
        Wait-Process -Id $p.ProcessId -Timeout 15 -ErrorAction SilentlyContinue
      }
    }

    # 2. Tasks: only the 4 names, and only when their action runs this app.
    if ($o.NoTasks) {
      Say 'Tasks: skipped (NoTasks)'
    } else {
      $needle = ($app.TrimEnd('\') + '\').ToLowerInvariant()
      foreach ($name in $TASKS) {
        $t = Get-ScheduledTask -TaskPath '\' -TaskName $name -ErrorAction SilentlyContinue
        if (-not $t) { continue }
        $ours = $false
        foreach ($a in @($t.Actions)) {
          if ($a.Arguments -and $a.Arguments.ToLowerInvariant().Contains($needle)) { $ours = $true }
        }
        if (-not $ours) { Warn "task '$name' runs another folder; left as it is"; continue }
        Act "remove task '$name'" { Unregister-ScheduledTask -TaskPath '\' -TaskName $name -Confirm:$false }
      }
    }

    # 3. Shortcuts
    if ($o.NoShortcuts) {
      Say 'Shortcuts: skipped (NoShortcuts)'
    } else {
      $menu = [Environment]::GetFolderPath('Programs')
      foreach ($f in @('Media Poster.url', 'Uninstall Media Poster.lnk')) {
        $path = Join-Path $menu $f
        if (Test-Path -LiteralPath $path) { Act "remove $path" { Remove-Item -LiteralPath $path -Force } }
      }
    }

    # 4. Program folder (app, uninstall.ps1, media-poster.cmd)
    if (Test-Path -LiteralPath $prog) {
      Act "delete $prog" {
        Set-Location -LiteralPath ([IO.Path]::GetTempPath())
        Remove-Item -LiteralPath $prog -Recurse -Force
      }
    } else {
      Say "not found: $prog"
    }

    # 5. Home and media: asked, default keep. A media folder inside home goes with home.
    # A folder that is a drive root or a main user folder is never offered for deletion.
    $sep = [IO.Path]::DirectorySeparatorChar
    $mediaInHome = $media.StartsWith($homeDir.TrimEnd($sep) + $sep, [StringComparison]::OrdinalIgnoreCase)
    $guarded = @($env:USERPROFILE, (Join-Path $env:USERPROFILE 'Videos'), (Join-Path $env:USERPROFILE 'Documents'),
      (Join-Path $env:USERPROFILE 'Desktop'), $env:LOCALAPPDATA, $env:APPDATA, [Environment]::GetFolderPath('MyVideos'))
    $mediaGuarded = ([IO.Path]::GetPathRoot($media).TrimEnd($sep) -eq $media.TrimEnd($sep))
    foreach ($g in $guarded) { if ($g -and $media.TrimEnd($sep) -eq $g.TrimEnd($sep)) { $mediaGuarded = $true } }
    $homeThere = Test-Path -LiteralPath $homeDir
    $mediaThere = (Test-Path -LiteralPath $media) -and -not $mediaInHome -and -not $mediaGuarded
    if ($mediaGuarded) { Say "The media folder $media is a main folder; it is never deleted here." }
    $homeQ = "Delete $homeDir (settings, database, tokens)?"
    if ($mediaInHome) { $homeQ = "Delete $homeDir (settings, database, tokens, and the media folder in it)?" }
    $mediaQ = "Delete the media folder $media with all its files?"
    $delHome = $false
    $delMedia = $false
    if ($o.KeepData) {
      Say 'Home and media: kept (KeepData)'
    } elseif ($o.DryRun) {
      if ($homeThere) { Say "[dry-run] would ask: $homeQ default No" }
      if ($mediaThere) { Say "[dry-run] would ask: $mediaQ default No" }
      $delHome = $o.DeleteHome -and $homeThere
      $delMedia = $o.DeleteMedia -and $mediaThere
    } else {
      if ($homeThere) { $delHome = $o.DeleteHome -or (Ask $homeQ) }
      if ($mediaThere) { $delMedia = $o.DeleteMedia -or (Ask $mediaQ) }
    }
    if ($delHome) { Act "move $homeDir to the Recycle Bin" { Recycle $homeDir } } elseif ($homeThere) { Say "kept: $homeDir" }
    if ($delMedia) { Act "move $media to the Recycle Bin" { Recycle $media } } elseif ($mediaThere) { Say "kept: $media" }

    if ($o.DryRun) { Say '[dry-run] end: nothing was changed.' } else { Say 'Media Poster is uninstalled.' }
  }

  try {
    Main
    return $true
  } catch {
    Write-Host ''
    Write-Host ('Media Poster uninstall stopped: ' + $_.Exception.Message) -ForegroundColor Red
    return $false
  } finally {
    $env:PSModulePath = $savedModulePath
  }
} $PSBoundParameters $PSScriptRoot

if ($PSCommandPath -and -not ($mediaPosterUninstallOk | Select-Object -Last 1)) { exit 1 }
