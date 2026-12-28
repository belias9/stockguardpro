[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][ValidatePattern('^[0-9]+\.[0-9]+\.[0-9]+(?:[-+][0-9A-Za-z.-]+)?$')][string]$Version,
    [Parameter(Mandatory = $true)][string]$SigningKeyPath,
    [string]$OutputDirectory = '',
    [ValidateSet('stable','beta','emergency')][string]$Channel = 'stable',
    [string]$ReleaseNotes = ''
)

$ErrorActionPreference = 'Stop'
$Repository = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
if (-not $OutputDirectory) { $OutputDirectory = Join-Path $Repository 'releases' }
$OutputDirectory = [IO.Path]::GetFullPath($OutputDirectory)
$releaseName = "StockGuardPro-v$Version"
$staging = Join-Path ([IO.Path]::GetTempPath()) ("stockguardpro-release-" + [guid]::NewGuid().ToString('N'))
$package = Join-Path $OutputDirectory "$releaseName.zip"
$manifest = Join-Path $OutputDirectory "$releaseName.release-manifest.json"
$signature = Join-Path $OutputDirectory "$releaseName.release-manifest.sig"

function Copy-RequiredTree([string]$source, [string]$target) {
    New-Item -ItemType Directory -Path $target -Force | Out-Null
    Get-ChildItem -LiteralPath $source -Force | Where-Object { $_.Name -notin @('.env', '.env.backup-before-atlas', 'logs', 'uploads', 'backups', 'test', 'node_modules') } | Copy-Item -Destination $target -Recurse -Force
}

try {
    if (-not (Test-Path -LiteralPath $SigningKeyPath -PathType Leaf)) { throw "Signing key not found: $SigningKeyPath" }
    if (Test-Path -LiteralPath $package) { throw "Release package already exists: $package" }
    New-Item -ItemType Directory -Path $staging -Force | Out-Null
    New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null
    Copy-RequiredTree (Join-Path $Repository 'frontend') (Join-Path $staging 'current\frontend')
    $backendTarget = Join-Path $staging 'current\backend'
    New-Item -ItemType Directory -Path $backendTarget -Force | Out-Null
    New-Item -ItemType Directory -Path (Join-Path $backendTarget 'scripts') -Force | Out-Null
    foreach ($name in @('config','middleware','models','plugins','routes','services','utils')) { Copy-RequiredTree (Join-Path $Repository "backend\$name") (Join-Path $backendTarget $name) }
    foreach ($name in @('server.js','server-local.js','package.json','package-lock.json')) { Copy-Item (Join-Path $Repository "backend\$name") (Join-Path $backendTarget $name) -Force }
    foreach ($name in @('backup.js','restore.js','verify-backup.js')) { Copy-Item (Join-Path $Repository "backend\scripts\$name") (Join-Path $backendTarget "scripts\$name") -Force }
    Copy-RequiredTree (Join-Path $Repository 'deployment\migrations') (Join-Path $staging 'migrations')
    Copy-RequiredTree (Join-Path $Repository 'deployment\updater') (Join-Path $staging 'updater')
    Copy-RequiredTree (Join-Path $Repository 'deployment\installer') (Join-Path $staging 'installer')
    New-Item -ItemType Directory -Path (Join-Path $staging 'portable-install') -Force | Out-Null
    Copy-Item (Join-Path $Repository 'portable-install\Start-LocalServer.ps1') (Join-Path $staging 'portable-install\Start-LocalServer.ps1') -Force
    Copy-Item (Join-Path $Repository 'deployment\production\RELEASE-README.md') (Join-Path $staging 'RELEASE-README.md') -Force
    $internalManifest = [ordered]@{ product = 'StockGuardPro'; version = $Version; channel = $Channel; createdAt = (Get-Date).ToUniversalTime().ToString('o'); minimumNodeVersion = '22.3.0'; databaseSchemaVersion = 1 }
    $internalManifest | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $staging 'current\manifest.json') -Encoding UTF8
    Push-Location (Join-Path $staging 'current\backend')
    try { & npm.cmd ci --omit=dev --ignore-scripts | Out-Host; if ($LASTEXITCODE -ne 0) { throw 'Production dependency installation failed' } } finally { Pop-Location }
    # Include the active application plus the updater and local launcher. The
    # installer copies current into the live tree and installs the updater
    # beside it so assigned releases can be installed automatically.
    Compress-Archive -Path (Join-Path $staging '*') -DestinationPath $package -CompressionLevel Optimal
    $packageHash = (Get-FileHash -LiteralPath $package -Algorithm SHA256).Hash.ToLowerInvariant()
    $manifestObject = [ordered]@{ product = 'StockGuardPro'; releaseId = $releaseName; version = $Version; channel = $Channel; packageName = [IO.Path]::GetFileName($package); packageSha256 = $packageHash; minimumNodeVersion = '22.3.0'; databaseSchemaVersion = 1; releaseNotes = $ReleaseNotes; createdAt = (Get-Date).ToUniversalTime().ToString('o') }
    $manifestObject | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $manifest -Encoding UTF8
    & node (Join-Path $Repository 'deployment\updater\sign-release.js') sign --private-key $SigningKeyPath --manifest $manifest --signature $signature
    if ($LASTEXITCODE -ne 0) { throw 'Release manifest signing failed' }
    Write-Host "Release package: $package"
    Write-Host "Release manifest: $manifest"
    Write-Host "Release signature: $signature"
} finally {
    if (Test-Path -LiteralPath $staging) { Remove-Item -LiteralPath $staging -Recurse -Force }
}
