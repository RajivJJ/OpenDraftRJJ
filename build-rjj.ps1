# Builds RJJ Draft for Windows with the RJJ plugins compiled in.
#
#   powershell -ExecutionPolicy Bypass -File .\build-rjj.ps1
#
# Run from anywhere; paths are relative to this file. The installer lands in
# src-tauri\target\release\bundle\nsis\.
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot

# Every RJJ plugin entry, separated by ';' as core expects on Windows.
$plugins = @(
  (Join-Path $root 'rjj-plugins\production\src\register.tsx')
)
foreach ($p in $plugins) {
  if (-not (Test-Path $p)) { throw "Plugin entry not found: $p" }
}
$env:OPENDRAFT_PLUGINS = $plugins -join ';'

if (-not (Test-Path (Join-Path $root 'frontend\node_modules'))) {
  Write-Host 'Installing frontend packages (first run)...'
  Push-Location (Join-Path $root 'frontend'); npm ci; Pop-Location
}

Push-Location $root
try {
  & (Join-Path $root 'frontend\node_modules\.bin\tauri.cmd') build
  if ($LASTEXITCODE -ne 0) { throw "Build failed ($LASTEXITCODE)" }
} finally {
  Pop-Location
  Remove-Item Env:OPENDRAFT_PLUGINS -ErrorAction SilentlyContinue
}

Get-ChildItem (Join-Path $root 'src-tauri\target\release\bundle\nsis\*.exe') |
  Sort-Object LastWriteTime -Descending | Select-Object -First 1 |
  ForEach-Object { Write-Host "`nInstaller: $($_.FullName)" }
