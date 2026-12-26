[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$InstallRoot,
    [Parameter(Mandatory = $true)][string]$CompanyId,
    [Parameter(Mandatory = $true)][string]$BranchId,
    [Parameter(Mandatory = $true)][string]$MongoUri,
    [Parameter(Mandatory = $true)][string]$SyncSecret,
    [Parameter(Mandatory = $true)][string]$ActivationToken,
    [string]$CloudApiUrl = '',
    [string]$ServerId = ([guid]::NewGuid().ToString()),
    [string]$Port = '8080'
)

$ErrorActionPreference = 'Stop'
if ($SyncSecret.Length -lt 32) { throw 'SyncSecret must contain at least 32 characters.' }
$configDirectory = Join-Path $InstallRoot 'config'
New-Item -ItemType Directory -Path $configDirectory -Force | Out-Null
$envPath = Join-Path $configDirectory '.env'
if (Test-Path -LiteralPath $envPath) { throw "Refusing to overwrite existing configuration: $envPath" }
$lines = @(
    'NODE_ENV=production',
    'APP_MODE=local',
    "PORT=$Port",
    "LOCAL_COMPANY_ID=$CompanyId",
    "BRANCH_ID=$BranchId",
    "LOCAL_SERVER_ID=$ServerId",
    "LOCAL_ACTIVATION_TOKEN=$ActivationToken",
    "MONGODB_URI_LOCAL=$MongoUri",
    "SYNC_SECRET=$SyncSecret"
)
if ($CloudApiUrl.Trim()) { $lines += "CLOUD_API_URL=$($CloudApiUrl.TrimEnd('/'))" }
$lines | Set-Content -LiteralPath $envPath -Encoding UTF8
Write-Host "Created $envPath"
Write-Host "Server ID: $ServerId"
