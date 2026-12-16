# Media Poster installer and updater (DESIGN 19.1, 19.2).
#
#   irm https://github.com/sapir12/media-poster/releases/latest/download/install.ps1 | iex
#
# ASCII only and no PowerShell 7 syntax: "irm | iex" runs in Windows PowerShell 5.1, which decodes
# non-ASCII bytes wrongly. Run the same line again to update: only the app folder is replaced.
#
# Test options. As a file they are parameters; "irm | iex" passes no parameters, so each one also
# has an environment variable (a parameter wins):
#   -ZipPath <zip>      MEDIA_POSTER_ZIP           install this local zip; SHA256SUMS must be next to it
#   -Version <tag>      MEDIA_POSTER_VERSION       this release tag (e.g. v1.0.0) instead of the latest
#   -InstallRoot <dir>  MEDIA_POSTER_INSTALL_ROOT  use <dir> instead of %LOCALAPPDATA%; needs -NoTasks -NoShortcuts
#   -DryRun             MEDIA_POSTER_DRY_RUN=1     print every action, change nothing
#   -NoTasks            MEDIA_POSTER_NO_TASKS=1    register no Task Scheduler tasks
#   -NoShortcuts        MEDIA_POSTER_NO_SHORTCUTS=1  make no Start menu shortcuts
#   -NoWinget           MEDIA_POSTER_NO_WINGET=1   never run winget; missing tools are only listed
#   -NoStart            MEDIA_POSTER_NO_START=1    do not start the app or open the browser
# Example (file): powershell -NoProfile -ExecutionPolicy Bypass -File install.ps1 -ZipPath dist\media-poster-v0.1.0.zip -DryRun
[CmdletBinding()]
param(
  [string]$ZipPath = '',
  [string]$Version = '',
  [string]$InstallRoot = '',
  [switch]$DryRun,
  [switch]$NoTasks,
  [switch]$NoShortcuts,
  [switch]$NoWinget,
  [switch]$NoStart
)

$mediaPosterInstallOk = & {
  param($P)
  Set-StrictMode -Version 2.0
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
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

  $REPO = 'sapir12/media-poster'
  $NODE_MIN = [version]'22.13.0'
  $DEFAULT_PORT = 8420

  function Has-Param($name) { return ($null -ne $P -and $P.ContainsKey($name) -and $P[$name]) }
  function Opt-Text($name, $envName) {
    if (Has-Param $name) { return [string]$P[$name] }
    $v = [Environment]::GetEnvironmentVariable($envName)
    if ($v) { return $v.Trim() }
    return ''
  }
  function Opt-Flag($name, $envName) {
    if (Has-Param $name) { return $true }
    $v = [Environment]::GetEnvironmentVariable($envName)
    return ($v -eq '1' -or $v -eq 'true' -or $v -eq 'yes')
  }

  $o = @{
    Zip = Opt-Text 'ZipPath' 'MEDIA_POSTER_ZIP'
    Version = Opt-Text 'Version' 'MEDIA_POSTER_VERSION'
    Root = Opt-Text 'InstallRoot' 'MEDIA_POSTER_INSTALL_ROOT'
    DryRun = Opt-Flag 'DryRun' 'MEDIA_POSTER_DRY_RUN'
    NoTasks = Opt-Flag 'NoTasks' 'MEDIA_POSTER_NO_TASKS'
    NoShortcuts = Opt-Flag 'NoShortcuts' 'MEDIA_POSTER_NO_SHORTCUTS'
    NoWinget = Opt-Flag 'NoWinget' 'MEDIA_POSTER_NO_WINGET'
    NoStart = Opt-Flag 'NoStart' 'MEDIA_POSTER_NO_START'
  }

  function Say($text) { Write-Host $text }
  function Warn($text) { Write-Host "! $text" -ForegroundColor Yellow }
  # Every change goes through here: printed always, run only without -DryRun.
  function Act($text, [scriptblock]$do) {
    if ($o.DryRun) { Write-Host "[dry-run] $text"; return }
    Write-Host "- $text"
    & $do
  }

  function Write-Utf8($path, $text) {
    [IO.File]::WriteAllText($path, $text, (New-Object Text.UTF8Encoding $false))
  }

  function Refresh-Path {
    $m = [Environment]::GetEnvironmentVariable('Path', 'Machine')
    $u = [Environment]::GetEnvironmentVariable('Path', 'User')
    $env:Path = (@($m, $u) | Where-Object { $_ }) -join ';'
  }

  function Find-Exe($name, [string[]]$extra) {
    $c = Get-Command $name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($c) { return $c.Source }
    foreach ($e in $extra) { if ($e -and (Test-Path -LiteralPath $e)) { return $e } }
    return $null
  }

  function Node-Version($node) {
    $out = & $node -v 2>$null
    if ($out -match '^v(\d+\.\d+\.\d+)') { return [version]$Matches[1] }
    return $null
  }

  function Find-Tools {
    $cf = $null
    if (${env:ProgramFiles(x86)}) { $cf = Join-Path ${env:ProgramFiles(x86)} 'cloudflared\cloudflared.exe' }
    return @{
      node = Find-Exe 'node.exe' @()
      ffmpeg = Find-Exe 'ffmpeg.exe' @()
      ffprobe = Find-Exe 'ffprobe.exe' @()
      cloudflared = Find-Exe 'cloudflared.exe' @($cf)
    }
  }

  # node.exe or conhost.exe whose command line points into this app folder. Never any other process.
  function Get-AppProcesses($dir) {
    $needle = ($dir.TrimEnd('\') + '\').ToLowerInvariant()
    @(Get-CimInstance Win32_Process -Filter "Name='node.exe' OR Name='conhost.exe'" |
      Where-Object { $_.CommandLine -and $_.CommandLine.ToLowerInvariant().Contains($needle) })
  }

  function Stop-AppProcesses($dir) {
    $procs = Get-AppProcesses $dir
    foreach ($p in $procs) {
      Act "stop $($p.Name) (PID $($p.ProcessId)) running from $dir" {
        Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
      }
    }
    if (-not $o.DryRun) {
      foreach ($p in $procs) { Wait-Process -Id $p.ProcessId -Timeout 15 -ErrorAction SilentlyContinue }
    }
    return $procs.Count
  }

  # .NET instead of Get-FileHash: no module needed.
  function Sha256-Hex($path) {
    $sha = [Security.Cryptography.SHA256]::Create()
    $stream = [IO.File]::OpenRead($path)
    try { return ([BitConverter]::ToString($sha.ComputeHash($stream)) -replace '-', '').ToLowerInvariant() }
    finally { $stream.Dispose(); $sha.Dispose() }
  }

  function Xml($s) { return [Security.SecurityElement]::Escape([string]$s) }

  # Paths written into a .cmd file: %LOCALAPPDATA% / %USERPROFILE% instead of the literal text,
  # so a user name with non-ASCII letters does not depend on the console code page.
  function Cmd-Path($path) {
    foreach ($v in @('LOCALAPPDATA', 'USERPROFILE')) {
      $val = [Environment]::GetEnvironmentVariable($v)
      if ($val -and $path.StartsWith($val, [StringComparison]::OrdinalIgnoreCase)) { return "%$v%" + $path.Substring($val.Length) }
    }
    return $path
  }

  function Settings-Port($homeDir) {
    $f = Join-Path $homeDir 'settings.yaml'
    if (Test-Path -LiteralPath $f) {
      foreach ($line in [IO.File]::ReadAllLines($f)) {
        if ($line -match '^port:\s*["'']?(\d+)') { return [int]$Matches[1] }
      }
    }
    return $DEFAULT_PORT
  }

  function Task-Xml($cmd, $user, $conhost, $arguments, $workDir) {
    $now = (Get-Date).ToString('yyyy-MM-ddTHH:mm:ss')
    $day = (Get-Date).Date.AddHours(4).ToString('yyyy-MM-ddTHH:mm:ss')
    $restart = ''
    $wake = 'false'
    $limit = 'PT1H'
    switch ($cmd) {
      'serve' {
        $trigger = "<LogonTrigger><Enabled>true</Enabled><UserId>$(Xml $user)</UserId></LogonTrigger>"
        $limit = 'PT0S'
        $restart = '<RestartOnFailure><Interval>PT1M</Interval><Count>3</Count></RestartOnFailure>'
        $what = 'Media Poster web UI (http://127.0.0.1). Starts at logon.'
      }
      'plan' {
        $trigger = "<TimeTrigger><Enabled>true</Enabled><StartBoundary>$now</StartBoundary><Repetition><Interval>PT10M</Interval><StopAtDurationEnd>false</StopAtDurationEnd></Repetition></TimeTrigger>"
        $wake = 'true'
        $what = 'Media Poster: reads the media folders every 10 minutes.'
      }
      'publish' {
        $trigger = "<TimeTrigger><Enabled>true</Enabled><StartBoundary>$now</StartBoundary><Repetition><Interval>PT5M</Interval><StopAtDurationEnd>false</StopAtDurationEnd></Repetition></TimeTrigger>"
        $wake = 'true'
        $limit = 'PT2H'
        $what = 'Media Poster: posts the next group when a slot is due. Every 5 minutes.'
      }
      'refresh-tokens' {
        $trigger = "<CalendarTrigger><Enabled>true</Enabled><StartBoundary>$day</StartBoundary><ScheduleByDay><DaysInterval>1</DaysInterval></ScheduleByDay></CalendarTrigger>"
        $what = 'Media Poster: refreshes Instagram tokens once a day.'
      }
    }
    return @"
<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Author>Media Poster installer</Author>
    <Description>$(Xml $what)</Description>
  </RegistrationInfo>
  <Triggers>$trigger</Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>$(Xml $user)</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings>
      <StopOnIdleEnd>false</StopOnIdleEnd>
      <RestartOnIdle>false</RestartOnIdle>
    </IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>$wake</WakeToRun>
    <ExecutionTimeLimit>$limit</ExecutionTimeLimit>
    <Priority>7</Priority>
    $restart
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>$(Xml $conhost)</Command>
      <Arguments>$(Xml $arguments)</Arguments>
      <WorkingDirectory>$(Xml $workDir)</WorkingDirectory>
    </Exec>
  </Actions>
</Task>
"@
  }

  function Main {
    # ---- 0. Paths and options
    $custom = [bool]$o.Root
    if ($custom) {
      if (-not [IO.Path]::IsPathRooted($o.Root)) { throw "InstallRoot must be a full path: $($o.Root)" }
      $base = [IO.Path]::GetFullPath($o.Root)
      # A dry run changes nothing, so it may print the task XML for a test root.
      if (-not $o.DryRun -and -not ($o.NoTasks -and $o.NoShortcuts)) {
        throw 'A different install root is for tests only: add -NoTasks -NoShortcuts (or MEDIA_POSTER_NO_TASKS=1, MEDIA_POSTER_NO_SHORTCUTS=1).'
      }
    } else {
      $base = $env:LOCALAPPDATA
    }
    $prog = Join-Path $base 'Programs\MediaPoster'
    $app = Join-Path $prog 'app'
    $appNew = Join-Path $prog 'app.new'
    $appOld = Join-Path $prog 'app.old'
    $homeDir = Join-Path $base 'MediaPoster'
    if ($custom) { $mediaDefault = Join-Path $base 'Videos\MediaPoster' } else { $mediaDefault = Join-Path $env:USERPROFILE 'Videos\MediaPoster' }
    $conhost = Join-Path $env:SystemRoot 'System32\conhost.exe'

    Say 'Media Poster installer'
    $flags = @()
    foreach ($k in @('DryRun', 'NoTasks', 'NoShortcuts', 'NoWinget', 'NoStart')) { if ($o[$k]) { $flags += $k } }
    if ($flags.Count -gt 0) { Say ('Options: ' + ($flags -join ', ')) }
    Say "Program: $prog"
    Say "Home:    $homeDir"

    # ---- 1. Windows
    $build = [Environment]::OSVersion.Version.Build
    if ($build -lt 17763) { throw "Windows 10 1809 (build 17763) or later is needed; this is build $build." }

    # ---- 2. Tools: Node.js, ffmpeg + ffprobe, cloudflared
    Refresh-Path
    $tools = Find-Tools
    $need = @()
    $nodeOld = $null
    if (-not $tools.node) { $need += 'OpenJS.NodeJS.LTS' }
    else {
      $nv = Node-Version $tools.node
      if (-not $nv -or $nv -lt $NODE_MIN) { $nodeOld = $nv }
    }
    if (-not $tools.ffmpeg -or -not $tools.ffprobe) { $need += 'Gyan.FFmpeg' }
    if (-not $tools.cloudflared) { $need += 'Cloudflare.cloudflared' }
    if ($nodeOld) { throw "Node.js $nodeOld at $($tools.node) is too old; $NODE_MIN or later is needed. Update it (e.g. winget upgrade OpenJS.NodeJS.LTS), then run this again." }

    if ($need.Count -gt 0) {
      if ($o.NoWinget) {
        foreach ($id in $need) { Warn "missing: $id (not installed: NoWinget)" }
      } else {
        $winget = Find-Exe 'winget.exe' @()
        if (-not $winget) {
          throw ("winget was not found. It is part of 'App Installer' from the Microsoft Store: " +
            'https://apps.microsoft.com/detail/9NBLGGH4NNS1 - install or update it, then run this line again. ' +
            'Or install these yourself: ' + ($need -join ', '))
        }
        foreach ($id in $need) {
          Act "winget install $id (the Node.js and cloudflared installers may ask for admin rights)" {
            & $winget install --id $id --exact --source winget --silent
            if ($LASTEXITCODE -ne 0) { Warn "winget install $id ended with code $LASTEXITCODE" }
          }
        }
        if (-not $o.DryRun) {
          Refresh-Path
          $tools = Find-Tools
          $still = @()
          if (-not $tools.node) { $still += 'node' }
          if (-not $tools.ffmpeg) { $still += 'ffmpeg' }
          if (-not $tools.ffprobe) { $still += 'ffprobe' }
          if (-not $tools.cloudflared) { $still += 'cloudflared' }
          if ($still.Count -gt 0) { throw ('Still not found after winget: ' + ($still -join ', ') + '. Open a new PowerShell window and run this line again.') }
          $nv = Node-Version $tools.node
          if (-not $nv -or $nv -lt $NODE_MIN) { throw "Node.js $nv is too old; $NODE_MIN or later is needed." }
        }
      }
    }
    foreach ($k in @('node', 'ffmpeg', 'ffprobe', 'cloudflared')) {
      if ($tools[$k]) { Say ("{0,-12} {1}" -f $k, $tools[$k]) }
    }
    $node = $tools.node
    if (-not $node -and -not $o.DryRun) { throw 'Node.js was not found.' }
    $pathDirs = @()
    foreach ($k in @('node', 'ffmpeg', 'ffprobe', 'cloudflared')) {
      if ($tools[$k]) {
        $d = Split-Path -Parent $tools[$k]
        if ($pathDirs -notcontains $d) { $pathDirs += $d }
      }
    }
    $pathArg = $pathDirs -join ';'

    # ---- 3. Release zip + SHA256SUMS, hash check (nothing is changed before this passes)
    $tmp = $null
    try {
      if ($o.Zip) {
        $zip = [IO.Path]::GetFullPath($o.Zip)
        if (-not (Test-Path -LiteralPath $zip)) { throw "Zip not found: $zip" }
        $sums = Join-Path (Split-Path -Parent $zip) 'SHA256SUMS'
        if (-not (Test-Path -LiteralPath $sums)) { throw "SHA256SUMS not found next to the zip: $sums" }
        $zipName = Split-Path -Leaf $zip
      } else {
        if ($o.Version) { $url = "https://github.com/$REPO/releases/download/$($o.Version)" } else { $url = "https://github.com/$REPO/releases/latest/download" }
        if ($o.DryRun) {
          Say "[dry-run] would download $url/SHA256SUMS and the zip it names, check the SHA-256, then install it"
          Say '[dry-run] give -ZipPath (MEDIA_POSTER_ZIP) to see the remaining steps'
          return
        }
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
        $tmp = Join-Path ([IO.Path]::GetTempPath()) ('media-poster-' + [Guid]::NewGuid().ToString('N'))
        New-Item -ItemType Directory -Path $tmp | Out-Null
        $sums = Join-Path $tmp 'SHA256SUMS'
        Say "Downloading $url/SHA256SUMS"
        Invoke-WebRequest -UseBasicParsing -Uri "$url/SHA256SUMS" -OutFile $sums
        $zipName = $null
        foreach ($line in [IO.File]::ReadAllLines($sums)) {
          if ($line -match '^[0-9a-fA-F]{64}\s+\*?(media-poster-v[0-9A-Za-z.\-]+\.zip)\s*$') { $zipName = $Matches[1]; break }
        }
        if (-not $zipName) { throw 'SHA256SUMS names no media-poster zip.' }
        $zip = Join-Path $tmp $zipName
        Say "Downloading $url/$zipName"
        Invoke-WebRequest -UseBasicParsing -Uri "$url/$zipName" -OutFile $zip
      }
      $expected = $null
      foreach ($line in [IO.File]::ReadAllLines($sums)) {
        if ($line -match '^([0-9a-fA-F]{64})\s+\*?(.+?)\s*$' -and $Matches[2] -eq $zipName) { $expected = $Matches[1].ToLowerInvariant() }
      }
      if (-not $expected) { throw "SHA256SUMS has no line for $zipName. Nothing was changed." }
      $actual = Sha256-Hex $zip
      if ($actual -ne $expected) { throw "SHA-256 of $zipName is $actual, SHA256SUMS says $expected. Nothing was changed." }
      Say "SHA-256 ok: $zipName"
      $version = ''
      if ($zipName -match '^media-poster-v(.+)\.zip$') { $version = $Matches[1] }

      # ---- 4. Unzip next to the app, check that it runs, then swap
      $update = Test-Path -LiteralPath $app
      Act "unzip $zipName to $appNew" {
        if (Test-Path -LiteralPath $appNew) { Remove-Item -LiteralPath $appNew -Recurse -Force }
        New-Item -ItemType Directory -Force -Path $appNew | Out-Null
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        [IO.Compression.ZipFile]::ExtractToDirectory($zip, $appNew)
      }
      Act "check: node $appNew\src\cli.ts version = $version" {
        $got = & $node --experimental-strip-types --disable-warning=ExperimentalWarning (Join-Path $appNew 'src\cli.ts') version 2>&1
        if ($LASTEXITCODE -ne 0 -or ([string]$got).Trim() -ne $version) {
          Remove-Item -LiteralPath $appNew -Recurse -Force -ErrorAction SilentlyContinue
          throw "The new app does not run with $node ($got). Nothing was changed."
        }
      }
    } finally {
      if ($tmp -and (Test-Path -LiteralPath $tmp)) { Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue }
    }

    $stopped = 0
    if ($update) {
      Say 'Update: stopping Media Poster processes that run from the app folder'
      $stopped = Stop-AppProcesses $app
    }
    Act "replace $app" {
      if (Test-Path -LiteralPath $appOld) { Remove-Item -LiteralPath $appOld -Recurse -Force }
      if (Test-Path -LiteralPath $app) {
        try {
          Rename-Item -LiteralPath $app -NewName 'app.old'
        } catch {
          Remove-Item -LiteralPath $appNew -Recurse -Force -ErrorAction SilentlyContinue
          throw "Cannot replace $app (a program may have a file or folder in it open): $($_.Exception.Message). The old app stays."
        }
      }
      Rename-Item -LiteralPath $appNew -NewName 'app'
      if (Test-Path -LiteralPath $appOld) { Remove-Item -LiteralPath $appOld -Recurse -Force -ErrorAction SilentlyContinue }
    }

    # ---- 5. Home folder and settings.yaml (kept on update)
    $settings = Join-Path $homeDir 'settings.yaml'
    if (-not (Test-Path -LiteralPath $settings)) {
      $quoted = "'" + $mediaDefault.Replace("'", "''") + "'"
      $yaml = "# Media Poster settings. The app's pages edit this file.`npaths:`n  data: ./data`n  media: $quoted`n"
      Act "create $settings (media folder: $mediaDefault)" {
        New-Item -ItemType Directory -Force -Path $homeDir | Out-Null
        Write-Utf8 $settings $yaml
      }
    } else {
      Say "keep $settings"
    }
    $port = Settings-Port $homeDir

    # Uninstaller next to the app (survives updates), and a helper for commands by hand.
    Act "copy uninstall.ps1 to $prog" {
      Copy-Item -LiteralPath (Join-Path $app 'scripts\uninstall.ps1') -Destination (Join-Path $prog 'uninstall.ps1') -Force
    }
    $nodeArgs = '--experimental-strip-types --disable-warning=ExperimentalWarning'
    $cmdText = "@echo off`r`nrem Media Poster command by hand, e.g.: media-poster.cmd publish --dry-run`r`n" +
      "`"$(Cmd-Path $node)`" $nodeArgs `"%~dp0app\src\cli.ts`" --home `"$(Cmd-Path $homeDir)`" --path `"$(($pathDirs | ForEach-Object { Cmd-Path $_ }) -join ';')`" %*`r`n"
    Act "write $prog\media-poster.cmd" {
      $oem = [Text.Encoding]::GetEncoding([Globalization.CultureInfo]::CurrentCulture.TextInfo.OEMCodePage)
      [IO.File]::WriteAllText((Join-Path $prog 'media-poster.cmd'), $cmdText, $oem)
    }

    # ---- 6. Tasks (current user, no admin). Home and PATH dirs are passed on the command line, so the
    # tasks do not depend on environment variables that may reach them only after the next logon.
    $user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
    $cli = Join-Path $app 'src\cli.ts'
    $taskCmds = @('serve', 'plan', 'publish', 'refresh-tokens')
    if ($o.NoTasks) {
      Say 'Tasks: skipped (NoTasks)'
    } else {
      foreach ($cmd in $taskCmds) {
        $name = "Media Poster - $cmd"
        $arguments = "--headless `"$node`" $nodeArgs `"$cli`" --home `"$homeDir`" --path `"$pathArg`" $cmd"
        $xml = Task-Xml $cmd $user $conhost $arguments $homeDir
        if ($o.DryRun) { Say "[dry-run] register task '$name':"; Say $xml; continue }
        Act "register task '$name'" { Register-ScheduledTask -TaskName $name -Xml $xml -Force | Out-Null }
      }
    }

    # ---- 7. Start menu shortcuts
    if ($o.NoShortcuts) {
      Say 'Shortcuts: skipped (NoShortcuts)'
    } else {
      $menu = [Environment]::GetFolderPath('Programs')
      Act "shortcut $menu\Media Poster.url -> http://127.0.0.1:$port/" {
        Write-Utf8 (Join-Path $menu 'Media Poster.url') "[InternetShortcut]`r`nURL=http://127.0.0.1:$port/`r`n"
      }
      Act "shortcut $menu\Uninstall Media Poster.lnk" {
        $shell = New-Object -ComObject WScript.Shell
        $lnk = $shell.CreateShortcut((Join-Path $menu 'Uninstall Media Poster.lnk'))
        $lnk.TargetPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
        $lnk.Arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$prog\uninstall.ps1`""
        $lnk.WorkingDirectory = $env:USERPROFILE
        $lnk.Save()
      }
    }

    # ---- 8. Start serve, open the browser (first run: password, media folder, language, then Setup)
    $url = "http://127.0.0.1:$port/"
    if ($o.NoStart) {
      Say 'Start: skipped (NoStart)'
      if ($stopped -gt 0) { Warn 'The app was stopped for the update and is not started again (NoStart).' }
    } else {
      if ($o.NoTasks) {
        Act "start serve (hidden): $node $cli serve" {
          $a = "--headless `"$node`" $nodeArgs `"$cli`" --home `"$homeDir`" --path `"$pathArg`" serve"
          Start-Process -FilePath $conhost -ArgumentList $a -WorkingDirectory $homeDir | Out-Null
        }
      } else {
        Act "start task 'Media Poster - serve'" { Start-ScheduledTask -TaskName 'Media Poster - serve' }
      }
      if (-not $o.DryRun) {
        $up = $false
        for ($i = 0; $i -lt 30 -and -not $up; $i++) {
          Start-Sleep -Seconds 1
          try {
            Invoke-WebRequest -UseBasicParsing -Uri "${url}login" -MaximumRedirection 0 -TimeoutSec 2 -ErrorAction Stop | Out-Null
            $up = $true
          } catch {
            if ($_.Exception.Response) { $up = $true }
          }
        }
        if (-not $up) { Warn "The app does not answer at $url. Run `"$prog\media-poster.cmd`" serve to see why (for example: port $port in use)." }
      }
      Act "open $url" { Start-Process $url }
    }

    if ($o.DryRun) { Say "[dry-run] end: $version would be installed; nothing was changed."; return }
    if ($update) { Say "Updated to $version." } else { Say "Installed $version." }
    Say "Open: $url"
    Say "Uninstall: Start menu > Uninstall Media Poster, or $prog\uninstall.ps1"
  }

  try {
    Main
    return $true
  } catch {
    Write-Host ''
    Write-Host ('Media Poster install stopped: ' + $_.Exception.Message) -ForegroundColor Red
    return $false
  } finally {
    $env:PSModulePath = $savedModulePath
  }
} $PSBoundParameters

if ($PSCommandPath -and -not ($mediaPosterInstallOk | Select-Object -Last 1)) { exit 1 }
