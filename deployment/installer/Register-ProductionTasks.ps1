[CmdletBinding()]
param(
    [string]$InstallRoot = 'C:\StockGuardPro',
    [Parameter(Mandatory = $true)][string]$PublicKeyPath,
    [switch]$Apply
)

$ErrorActionPreference = 'Stop'
$startScript = Join-Path $InstallRoot 'portable-install\Start-LocalServer.ps1'
if (-not (Test-Path -LiteralPath $startScript)) { throw "Missing server start script: $startScript" }
$updateScript = Join-Path $InstallRoot 'updater\Update-StockGuardPro.ps1'
if (-not (Test-Path -LiteralPath $updateScript)) { throw "Missing update agent: $updateScript" }
if (-not (Test-Path -LiteralPath $PublicKeyPath -PathType Leaf)) { throw "Public key not found: $PublicKeyPath" }

$serverAction = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$startScript`" -InstallRoot `"$InstallRoot`""
$serverTrigger = New-ScheduledTaskTrigger -AtStartup
$serverPrincipal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$updateAction = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$updateScript`" -InstallRoot `"$InstallRoot`" -PublicKeyPath `"$PublicKeyPath`" -Install"
$updateStartupTrigger = New-ScheduledTaskTrigger -AtStartup
$updateRepeatingTrigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 15) -RepetitionDuration (New-TimeSpan -Days 3650)

if (-not $Apply) {
    Write-Host 'Preview only. The following scheduled tasks would be registered:'
    Write-Host '  StockGuardPro Local Server (SYSTEM, at startup)'
    Write-Host '  StockGuardPro Update Agent (SYSTEM, every 15 minutes)'
    Write-Host 'Run again with -Apply from an elevated PowerShell window.'
    return
}
Register-ScheduledTask -TaskName 'StockGuardPro Local Server' -Action $serverAction -Trigger $serverTrigger -Principal $serverPrincipal -Force | Out-Null
Register-ScheduledTask -TaskName 'StockGuardPro Update Agent' -Action $updateAction -Trigger @($updateStartupTrigger, $updateRepeatingTrigger) -Principal $serverPrincipal -Force | Out-Null
Start-ScheduledTask -TaskName 'StockGuardPro Local Server'
Write-Host 'StockGuardPro server and update agent tasks registered.'
