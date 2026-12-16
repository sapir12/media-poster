# Builds the release zip and SHA256SUMS (DESIGN 19.4 steps 4-6). The release workflow and a local
# build run this same script, so both make the same files.
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\pack.ps1 [-OutDir <dir>]
# Output: <OutDir>\media-poster-v<version>.zip and <OutDir>\SHA256SUMS (default OutDir: dist).
# Zip content: src\, node_modules\ (production only, from "npm ci --omit=dev" in a staging folder),
# package.json, scripts\. The working copy is not changed (dev dependencies stay).
# ASCII only: Windows PowerShell 5.1 reads scripts without a BOM as ANSI.
[CmdletBinding()]
param([string]$OutDir = '')

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2.0
# Windows PowerShell 5.x started from a PowerShell 7 process (CI shell, Windows Terminal, a tool) inherits
# PowerShell 7's PSModulePath and then loads 7's modules: Get-FileHash, CIM and task cmdlets go missing.
# So this process gets the module path a fresh 5.1 would have; this script runs in its own process.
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
$root = Split-Path -Parent $PSScriptRoot
if (-not $OutDir) { $OutDir = Join-Path $root 'dist' }
$OutDir = [IO.Path]::GetFullPath($OutDir)

$pkg = Get-Content -Raw -LiteralPath (Join-Path $root 'package.json') | ConvertFrom-Json
$tag = 'v' + $pkg.version
$name = "media-poster-$tag.zip"
$zip = Join-Path $OutDir $name
$stage = Join-Path $OutDir 'stage'

if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
New-Item -ItemType Directory -Force -Path $stage | Out-Null
foreach ($f in @('package.json', 'package-lock.json', '.npmrc')) {
  $src = Join-Path $root $f
  if (Test-Path -LiteralPath $src) { Copy-Item -LiteralPath $src -Destination $stage }
}

Write-Host "npm ci --omit=dev (in $stage)"
Push-Location -LiteralPath $stage
try {
  & npm.cmd ci --omit=dev --ignore-scripts --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { throw "npm ci failed (exit $LASTEXITCODE)" }
} finally {
  Pop-Location
}
Remove-Item -LiteralPath (Join-Path $stage 'package-lock.json') -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath (Join-Path $stage '.npmrc') -Force -ErrorAction SilentlyContinue
Copy-Item -LiteralPath (Join-Path $root 'src') -Destination $stage -Recurse
Copy-Item -LiteralPath (Join-Path $root 'scripts') -Destination $stage -Recurse

if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip -Force }
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$prefix = $stage.TrimEnd('\') + '\'
$files = Get-ChildItem -LiteralPath $stage -Recurse -File | Sort-Object FullName
$archive = [IO.Compression.ZipFile]::Open($zip, [IO.Compression.ZipArchiveMode]::Create)
try {
  foreach ($file in $files) {
    # Forward slashes: the zip standard; Expand-Archive and .NET read both.
    $entry = $file.FullName.Substring($prefix.Length).Replace('\', '/')
    [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $file.FullName, $entry, [IO.Compression.CompressionLevel]::Optimal) | Out-Null
  }
} finally {
  $archive.Dispose()
}
Remove-Item -LiteralPath $stage -Recurse -Force

$sha = [Security.Cryptography.SHA256]::Create()
$stream = [IO.File]::OpenRead($zip)
try { $hash = ([BitConverter]::ToString($sha.ComputeHash($stream)) -replace '-', '').ToLowerInvariant() }
finally { $stream.Dispose(); $sha.Dispose() }
# sha256sum format: "<hash>  <file>", LF.
[IO.File]::WriteAllText((Join-Path $OutDir 'SHA256SUMS'), "$hash  $name`n", (New-Object Text.UTF8Encoding $false))
Write-Host "$name ($($files.Count) files)"
Write-Host "SHA256 $hash"
