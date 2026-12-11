# Builds the RJJ Draft MCP server, the connection Hermes and Claude use to
# read and edit your scripts and their breakdown.
#
#   powershell -ExecutionPolicy Bypass -File .\build-rjj-mcp.ps1 -Project "D:\Projects\RJJ_Film"
#
# Prints the lines to paste into Hermes' config.yaml and Claude's config.
# Run it again after pulling changes; nothing else needs updating.
param(
  [string]$Project = 'D:\Projects\RJJ_Film'
)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$mcp = Join-Path $root 'rjj-plugins\mcp'

if (-not (Test-Path (Join-Path $root 'frontend\node_modules'))) {
  Write-Host 'Installing frontend packages (first run)...'
  Push-Location (Join-Path $root 'frontend'); npm ci; Pop-Location
  if ($LASTEXITCODE -ne 0) { throw "npm ci failed in frontend ($LASTEXITCODE)" }
}

Push-Location $mcp
try {
  Write-Host 'Installing the MCP server''s packages...'
  npm ci --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { throw "npm ci failed ($LASTEXITCODE)" }
  & (Join-Path $root 'frontend\node_modules\.bin\vite.cmd') build
  if ($LASTEXITCODE -ne 0) { throw "Build failed ($LASTEXITCODE)" }
} finally {
  Pop-Location
}

$server = Join-Path $mcp 'dist\rjj-draft-mcp.mjs'
if (-not (Test-Path $server)) { throw "The build did not produce $server" }
if (-not (Test-Path $Project)) { Write-Warning "No folder $Project yet. Create it, or run again with -Project ""<your project folder>""." }

$node = (Get-Command node).Source
$yamlServer = $server -replace '\\', '/'
$yamlProject = $Project -replace '\\', '/'
$jsonServer = $server -replace '\\', '\\'
$jsonProject = $Project -replace '\\', '\\'

Write-Host "`nBuilt: $server"
Write-Host "`n--- Hermes: add under mcp_servers: in %USERPROFILE%\.hermes\config.yaml, then /reload-mcp ---"
Write-Host @"
mcp_servers:
  rjj_draft:
    command: "node"
    args: ["$yamlServer", "--project", "$yamlProject"]
"@
Write-Host "`n--- Claude Desktop: add under ""mcpServers"" in Settings > Developer > Edit Config, then restart Claude ---"
Write-Host @"
"rjj-draft": {
  "command": "node",
  "args": ["$jsonServer", "--project", "$jsonProject"]
}
"@
Write-Host "`n(node is $node)"
