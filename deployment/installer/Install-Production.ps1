[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$Bundle,
    [string]$InstallRoot = 'C:\StockGuardPro'
)

$ErrorActionPreference = 'Stop'
$bundlePath = [IO.Path]::GetFullPath($Bundle)
if (-not (Test-Path -LiteralPath $bundlePath -PathType Container)) { throw "Bundle directory not found: $bundlePath" }
if (Test-Path -LiteralPath $InstallRoot) { throw "Install root already exists. Use the upgrade agent for an existing installation: $InstallRoot" }
$currentSource = Join-Path $bundlePath 'current'
if (-not (Test-Path -LiteralPath $currentSource -PathType Container)) { throw 'The production bundle must contain a current directory.' }

foreach ($directory in @('current','config','versions','backups','logs','staging','updater')) {
    New-Item -ItemType Directory -Path (Join-Path $InstallRoot $directory) -Force | Out-Null
}
Copy-Item -LiteralPath $currentSource -Destination (Join-Path $InstallRoot 'current') -Recurse -Force
if (Test-Path -LiteralPath (Join-Path $bundlePath 'updater')) {
    Copy-Item -LiteralPath (Join-Path $bundlePath 'updater\*') -Destination (Join-Path $InstallRoot 'updater') -Recurse -Force
}
New-Item -ItemType Directory -Path (Join-Path $InstallRoot 'portable-install') -Force | Out-Null
if (Test-Path -LiteralPath (Join-Path $bundlePath 'portable-install\Start-LocalServer.ps1')) {
    Copy-Item -LiteralPath (Join-Path $bundlePath 'portable-install\Start-LocalServer.ps1') -Destination (Join-Path $InstallRoot 'portable-install\Start-LocalServer.ps1') -Force
}
Copy-Item -LiteralPath (Join-Path $bundlePath 'RELEASE-README.md') -Destination (Join-Path $InstallRoot 'RELEASE-README.md') -Force -ErrorAction SilentlyContinue
Write-Host "StockGuardPro production files installed at $InstallRoot"
Write-Host 'Next: create config\.env, place the public release key in config\release-public.pem, then register the server and update tasks.'
