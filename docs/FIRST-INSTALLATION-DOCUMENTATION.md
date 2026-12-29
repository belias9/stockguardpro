# StockGuardPro First Production Installation

Running log for the first real release and company-server installation. Update this file as the rollout continues.

## Security

Never record release private keys, `SYNC_SECRET` values, activation tokens, MongoDB passwords, JWT secrets, or platform passwords here. Use placeholders such as `<COMPANY_ID>` and `<ACTIVATION_TOKEN>`.

## Deployment layout

- Primary online backend: Railway.
- Railway backend: `https://stockguardpro-production.up.railway.app`.
- Railway API: `https://stockguardpro-production.up.railway.app/api`.
- Render: backup hosting provider.
- Company installation root: `C:\StockGuardPro`.
- Temporary workspace: `C:\temp`.
- Local MongoDB database: `stockguardpro_local`.
- Local server port: `8080`.

## Release preparation

The release contains the bundled French translation and the Super Admin company-details feature showing live branch and warehouse IDs.

Relevant commits:

- `07a16bf` — Add complete French UI translation and fresh release tooling.
- `5203ef6` — Include updater in production release bundles.
- `803395e` — Show branch and warehouse IDs in company details.
- `d175d72` — Fix production task trigger registration.
- `c22374c` — Document the first production installation.

### Packaging corrections

1. The builder's default output path was fixed because `$PSScriptRoot` was evaluated too early.
2. The builder was changed to include `current`, `installer`, `migrations`, `portable-install`, `updater`, and `RELEASE-README.md` in the ZIP. The first package contained only `current` and was not installed.
3. Old generated `1.0.1`, `1.0.2`, and partial `1.0.3` artifacts were removed before rebuilding the fresh `1.0.1` package.

### Build command

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "C:\Users\user\stockguardpro\deployment\production\Build-Release.ps1" -Version "1.0.1" -SigningKeyPath "C:\StockGuardProReleaseKeys\stockguardpro-release-private.pem" -OutputDirectory "C:\Users\user\stockguardpro\releases" -Channel stable -ReleaseNotes "Complete French translation and automatic update support."
```

Generated files:

```text
StockGuardPro-v1.0.1.zip
StockGuardPro-v1.0.1.release-manifest.json
StockGuardPro-v1.0.1.release-manifest.sig
```

The corrected ZIP was extracted and verified to contain:

```text
current
installer
migrations
portable-install
updater
RELEASE-README.md
```

## Super Admin release

The old release was paused. The new release record used:

```text
Release ID: 1.0.1-fr-final-20261229
Version: 1.0.1
Channel: stable
Package: StockGuardPro-v1.0.1.zip
Minimum Node: 22.3.0
Database schema: 1
```

The new release must be approved and assigned only to the first test company after the local server passes its health check.

## Railway backend

Railway initially failed with:

```text
failed to solve: secret ID missing for "" environment variable
```

Cause: an empty/malformed Railway variable entry. The blank entry was removed.

Railway then returned:

```text
status: OK
environment.mode: cloud
database.state: connected
features.sync: True
nodeVersion: 22.24.0
```

Required Railway variables for this workflow:

```text
APP_MODE=cloud
SYNC_SECRET=<private shared secret>
SYNC_ENABLED=true
```

The same `SYNC_SECRET` is used only in the company server's private `.env`.

Railway reported database name `stockguard_dev`. Before real company data is used, confirm that this is intentional. If it is a development database, change Railway's `MONGODB_URI` and redeploy.

## Company-server progress

### Completed

- Confirmed prerequisites: MongoDB `9.0.4`, Node.js `v24.22.1`, npm `11.19.1`.
- Downloaded `StockGuardPro-v1.0.1.zip` into `C:\temp`.
- Extracted it to `C:\temp\StockGuardPro-v1.0.1`.
- Confirmed the corrected package contents listed above.
- Installed production files to `C:\StockGuardPro`.
- Copied the public release key to `C:\StockGuardPro\updater\stockguardpro-release-public.pem`.
- Created `C:\StockGuardPro\config\.env` without recording secrets.

### Errors and fixes

#### Old ZIP had no updater

The first ZIP contained only `current`, so it was not used. The package was rebuilt and verified before installation.

#### Updater was not copied by the installer

The installer completed but did not copy `Update-StockGuardPro.ps1` because it used `Copy-Item -LiteralPath` with a wildcard. The updater files were copied manually for this installation. The installer has now been corrected to use wildcard-aware `Copy-Item -Path`; this fix must be included in the next release bundle.

#### Scheduled-task trigger error

The task script failed with:

```text
Parameter set cannot be resolved using the specified named parameters.
```

Cause: Windows PowerShell does not allow `New-ScheduledTaskTrigger -Once -AtStartup` in one trigger. The script was fixed to use a startup trigger plus a separate repeating trigger and pushed as `d175d72`.

Download the fixed script on the company server:

```powershell
Invoke-WebRequest -Uri "https://raw.githubusercontent.com/belias9/stockguardpro/main/deployment/installer/Register-ProductionTasks.ps1" -OutFile "C:\temp\Register-ProductionTasks.ps1"
```

## Current next step

Task registration is complete. The company server reported:

```text
StockGuardPro server and update agent tasks registered.
```

The first local health check failed because the server was not listening on port `8080`:

```text
Invoke-RestMethod http://127.0.0.1:8080/api/health
Unable to connect to the remote server
```

Both scheduled tasks currently show `Ready`, which means the local-server process started and then exited or did not remain running. The next step is to inspect the task exit code and run the launcher directly to capture the startup error.

### Health check

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "C:\temp\Register-ProductionTasks.ps1" -InstallRoot "C:\StockGuardPro" -PublicKeyPath "C:\StockGuardPro\updater\stockguardpro-release-public.pem"
```

Expected tasks:

```text
StockGuardPro Local Server (SYSTEM, at startup)
StockGuardPro Update Agent (SYSTEM, every 15 minutes)
```

The tasks were applied successfully with:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "C:\temp\Register-ProductionTasks.ps1" -InstallRoot "C:\StockGuardPro" -PublicKeyPath "C:\StockGuardPro\updater\stockguardpro-release-public.pem" -Apply
```

Then test:

```powershell
Invoke-RestMethod "http://127.0.0.1:8080/api/health"
```

Only after the local health check succeeds should release `1.0.1-fr-final-20261229` be assigned to the first company.

## Ongoing update log

| Date | Event |
|---|---|
| 2026-12-29 | Railway blank-variable deployment error fixed. |
| 2026-12-29 | Railway returned `OK`, MongoDB connected, and sync enabled. |
| 2026-12-29 | Corrected release ZIP extracted and verified. |
| 2026-12-29 | Production files installed under `C:\StockGuardPro`. |
| 2026-12-29 | Public release key copied to the updater directory. |
| 2026-12-29 | Company `.env` generated without recording secrets. |
| 2026-12-29 | Scheduled-task trigger fix pushed as `d175d72`. |
| 2026-12-29 | Local server and update-agent tasks registered successfully as SYSTEM tasks. |
| 2026-12-29 | Local health check could not connect to `127.0.0.1:8080`; both tasks currently show `Ready`. Startup error investigation pending. |
