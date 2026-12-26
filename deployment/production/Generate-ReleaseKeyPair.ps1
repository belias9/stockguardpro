[CmdletBinding()]
param([Parameter(Mandatory = $true)][string]$OutputDirectory)
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null
& node (Join-Path $PSScriptRoot '..\updater\sign-release.js') generate --private-key (Join-Path $OutputDirectory 'stockguardpro-release-private.pem') --public-key (Join-Path $OutputDirectory 'stockguardpro-release-public.pem')
if ($LASTEXITCODE -ne 0) { throw 'Could not generate release key pair' }
Write-Warning 'Keep the private key outside GitHub and outside client installations. Install only the public key on client update agents.'
