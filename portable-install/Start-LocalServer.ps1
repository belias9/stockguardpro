[CmdletBinding()]
param([string]$InstallRoot = 'C:\StockGuardPro')
$ErrorActionPreference = 'Stop'
$applicationRoot = if (Test-Path -LiteralPath (Join-Path $InstallRoot 'current')) { Join-Path $InstallRoot 'current' } else { $InstallRoot }
$backend = Join-Path $applicationRoot 'backend'
$envFile = Join-Path $InstallRoot 'config\.env'
if (-not (Test-Path -LiteralPath $envFile)) { $envFile = Join-Path $backend '.env' }
if (-not (Test-Path -LiteralPath $envFile)) { throw "Missing $envFile. Generate it on this server first." }
$env:STOCKGUARD_ENV_FILE = $envFile
Push-Location $backend
try { & node server-local.js } finally { Pop-Location }
