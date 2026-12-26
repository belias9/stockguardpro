[CmdletBinding()]
param(
    [string]$InstallRoot = 'C:\StockGuardPro',
    [string]$PublicKeyPath = '',
    [string]$AgentVersion = '1.0.0',
    [switch]$Install
)

$ErrorActionPreference = 'Stop'
$configPath = Join-Path $InstallRoot 'config\.env'
if (-not (Test-Path -LiteralPath $configPath)) { throw "Missing protected configuration: $configPath" }
if (-not $PublicKeyPath) { $PublicKeyPath = Join-Path $InstallRoot 'updater\stockguardpro-release-public.pem' }
if (-not (Test-Path -LiteralPath $PublicKeyPath)) { throw "Missing release verification key: $PublicKeyPath" }

function Read-Env([string]$path) {
    $values = @{}
    Get-Content -LiteralPath $path | ForEach-Object { if ($_ -match '^\s*([^#=][^=]*)=(.*)$') { $values[$matches[1].Trim()] = $matches[2].Trim().Trim('"') } }
    return $values
}
function Sign([object]$body, [string]$secret) { $json = $body | ConvertTo-Json -Compress -Depth 10; $h = [Security.Cryptography.HMACSHA256]::new([Text.Encoding]::UTF8.GetBytes($secret)); try { return ([BitConverter]::ToString($h.ComputeHash([Text.Encoding]::UTF8.GetBytes($json)))).Replace('-','').ToLowerInvariant() } finally { $h.Dispose() } }
function Call-UpdateApi([string]$path, [object]$body, [hashtable]$envValues) {
    $json = $body | ConvertTo-Json -Compress -Depth 10
    $headers = @{ 'X-Update-Company' = $envValues.LOCAL_COMPANY_ID; 'X-Update-Node' = $envValues.LOCAL_SERVER_ID; 'X-Update-Signature' = (Sign $body $envValues.SYNC_SECRET) }
    return Invoke-RestMethod -Uri "$($envValues.CLOUD_API_URL.TrimEnd('/'))$path" -Method Post -ContentType 'application/json' -Headers $headers -Body $json -TimeoutSec 30
}

$envValues = Read-Env $configPath
foreach ($key in @('CLOUD_API_URL','LOCAL_COMPANY_ID','LOCAL_SERVER_ID','SYNC_SECRET')) { if (-not $envValues[$key]) { throw "$key is required for remote updates" } }
$check = Call-UpdateApi '/updates/check' @{ agentVersion = $AgentVersion } $envValues
if (-not $check.update) { Write-Host 'No approved update is assigned to this company server.'; exit 0 }
$update = $check.update
if (-not $Install) { Write-Host "Update available: $($update.version)"; Write-Host 'Run again with -Install after confirming the maintenance window.'; exit 0 }

$staging = Join-Path $InstallRoot ("staging\update-" + [guid]::NewGuid().ToString('N'))
$versionDir = Join-Path $InstallRoot "versions\$($update.version)"
$backupDir = Join-Path $InstallRoot "backups\before-$($update.version)-$(Get-Date -Format yyyyMMddHHmmss)"
New-Item -ItemType Directory -Path $staging,$versionDir,$backupDir -Force | Out-Null
try {
    Call-UpdateApi '/updates/report' @{ assignmentId = $update.assignmentId; status = 'downloading'; agentVersion = $AgentVersion } $envValues | Out-Null
    $manifestPath = Join-Path $staging 'release-manifest.json'; $signaturePath = Join-Path $staging 'release-manifest.sig'; $packagePath = Join-Path $staging $update.packageName
    Invoke-WebRequest -Uri $update.manifestUrl -OutFile $manifestPath -UseBasicParsing
    Invoke-WebRequest -Uri $update.signatureUrl -OutFile $signaturePath -UseBasicParsing
    Invoke-WebRequest -Uri $update.packageUrl -OutFile $packagePath -UseBasicParsing
    $hash = (Get-FileHash -LiteralPath $packagePath -Algorithm SHA256).Hash.ToLowerInvariant(); if ($hash -ne $update.packageSha256) { throw 'Downloaded package SHA-256 does not match the approved release' }
    & node (Join-Path $InstallRoot 'updater\sign-release.js') verify --public-key $PublicKeyPath --manifest $manifestPath --signature $signaturePath
    if ($LASTEXITCODE -ne 0) { throw 'Release signature verification failed' }
    Call-UpdateApi '/updates/report' @{ assignmentId = $update.assignmentId; status = 'installing'; agentVersion = $AgentVersion } $envValues | Out-Null
    if (Get-Command mongodump -ErrorAction SilentlyContinue) { & mongodump --uri $envValues.MONGODB_URI_LOCAL --archive=(Join-Path $backupDir 'database.archive.gz') --gzip; if ($LASTEXITCODE -ne 0) { throw 'MongoDB backup failed; update cancelled' } } else { throw 'mongodump is required before installing updates' }
    Expand-Archive -LiteralPath $packagePath -DestinationPath $staging -Force
    $newCurrent = Join-Path $staging 'current'; if (-not (Test-Path -LiteralPath $newCurrent)) { throw 'Release package has no current application directory' }
    $active = Join-Path $InstallRoot 'current'; $previous = Join-Path $InstallRoot 'previous'
    $task = 'StockGuardPro Local Server'; Stop-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue
    if (Test-Path -LiteralPath $previous) { Remove-Item -LiteralPath $previous -Recurse -Force }
    if (Test-Path -LiteralPath $active) { Move-Item -LiteralPath $active -Destination $previous }
    Move-Item -LiteralPath $newCurrent -Destination $active
    Start-ScheduledTask -TaskName $task -ErrorAction Stop
    Start-Sleep -Seconds 8
    $health = Invoke-RestMethod -Uri "http://127.0.0.1:$($envValues.PORT)/api/health" -TimeoutSec 15
    if ($health.status -ne 'OK' -or $health.version -ne $update.version) { throw 'Updated server did not pass the expected health/version check' }
    Call-UpdateApi '/updates/report' @{ assignmentId = $update.assignmentId; status = 'installed'; installedVersion = $update.version; agentVersion = $AgentVersion } $envValues | Out-Null
    Write-Host "StockGuardPro $($update.version) installed successfully. Backup: $backupDir"
} catch {
    $active = Join-Path $InstallRoot 'current'; $previous = Join-Path $InstallRoot 'previous'; Stop-ScheduledTask -TaskName 'StockGuardPro Local Server' -ErrorAction SilentlyContinue
    if (Test-Path -LiteralPath $active) { Remove-Item -LiteralPath $active -Recurse -Force }
    if (Test-Path -LiteralPath $previous) { Move-Item -LiteralPath $previous -Destination $active }
    Start-ScheduledTask -TaskName 'StockGuardPro Local Server' -ErrorAction SilentlyContinue
    try { Call-UpdateApi '/updates/report' @{ assignmentId = $update.assignmentId; status = 'failed'; error = $_.Exception.Message; agentVersion = $AgentVersion } $envValues | Out-Null } catch {}
    throw
} finally { if (Test-Path -LiteralPath $staging) { Remove-Item -LiteralPath $staging -Recurse -Force } }
