# StockGuardPro First Production Installation

Running log for the first real release and company-server installation. Update this file as the rollout continues.

## Security

Never record release private keys, `SYNC_SECRET` values, activation tokens, MongoDB passwords, JWT secrets, or platform passwords here. Use placeholders such as `<COMPANY_ID>` and `<ACTIVATION_TOKEN>`.

## Deployment layout

- Primary online backend: Railway.
- Railway backend: `https://stockguardpro-production.up.railway.app`.
- Railway API: `https://stockguardpro-production.up.railway.app/api`.
- Vercel frontend: `https://stockguardpro-frontend-ls9w.vercel.app/`.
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

Task diagnostics returned `LastTaskResult = 1` for both `StockGuardPro Local Server` and `StockGuardPro Update Agent`.

The application was initially copied to `C:\StockGuardPro\current\current`; its contents were moved up to `C:\StockGuardPro\current`, and `C:\StockGuardPro\current\backend` now exists.

The next direct startup then failed because the generated company environment did not yet contain the required production JWT secrets:

```text
JWT_SECRET must be set to a unique secret of at least 32 characters in production
```

Three unique local secrets must be added: `JWT_SECRET`, `JWT_REFRESH_SECRET`, and `PLATFORM_JWT_SECRET`.

After log-folder ownership and SYSTEM permissions were corrected, the direct startup still failed with `Local-server activation is invalid, expired, revoked or bound to another company/server`. The next action is to reconcile the `.env` company/server IDs and activation token with a fresh active Super Admin activation.

The activation token was updated, but startup still requires a complete match between the token, `LOCAL_COMPANY_ID`, and `LOCAL_SERVER_ID`. The token must be issued for this exact server ID and active company activation; changing the token alone is insufficient.

If the local values appear correct, the activation may have been issued by a different backend/database than the Railway API configured in `CLOUD_API_URL`. The activation request, approval, and token must all be created through the Railway-backed Super Admin system used by this company server.

The validation code is functioning as designed: it looks up an `active` activation by exact company ID and server ID, then checks the bcrypt token hash. To remove hosting/database ambiguity, the next activation must be requested and approved through Railway's own app URL, `https://stockguardpro-production.up.railway.app`, not through the Render backup or an older frontend configuration.

After the fresh activation was corrected, local startup progressed past activation and then failed because MongoDB could not connect after five retries. The next check is the local MongoDB Windows service and a direct `mongosh` ping.

The MongoDB service was found installed but `Stopped`. Starting it from a non-elevated PowerShell returned an access error. MongoDB must be started from Administrator PowerShell.

Starting MongoDB from Administrator PowerShell also failed. The MongoDB service command and Windows Service Control Manager event must be inspected before changing its configuration or data directory.

MongoDB service diagnostics: the service runs as `NT AUTHORITY\NetworkService`, uses `C:\Program Files\MongoDB\Server\9.0\bin\mongod.cfg`, and exits with Windows error `1067`. Event 7034 only reports unexpected termination; MongoDB's own configuration/log output is required for the root cause.

MongoDB's log identified the root cause: WiredTiger recovery completed, then MongoDB 9.0.4 aborted while creating its internal `_mdb_catalog` with `ObjectAlreadyExists: 17: File exists`. No data directory has been deleted or repaired. The next step is a read-only inventory of the configured data directory before choosing a recoverable move or repair path.

The data directory inventory shows many collection/index WiredTiger files, `WiredTiger*`, `_mdb_catalog.wt`, journal files, and a `mongod.lock`. This is existing local data, not an empty database. The service is stopped, so a cold filesystem backup must be made before any repair or data-directory move.

Railway returned `Route not found: GET /` and `Route not found: GET /api` when those browser paths were opened. This is expected for the API-only deployment. The valid health endpoint is `https://stockguardpro-production.up.railway.app/api/health`; the company and Super Admin browser pages must use the separate frontend deployment configured to call that API.

Latest Railway health check returned `OK`; MongoDB is connected, `features.sync` is `true`, and the cloud process is healthy. The API reports database `stockguard_dev`, which still needs confirmation as the intended live database. The local activation failure is not caused by Railway downtime.

The frontend source already configures Railway as the primary API and Render as the read-only failover in `frontend/js/core/runtime-config.js`:

```text
Primary: https://stockguardpro-production.up.railway.app/api
Fallback: https://stockguardpro-api.onrender.com/api
```

The separate frontend host must redeploy the current repository version and browser cache must be refreshed before this configuration is visible online.

The browser console check `fetch(window.STOCKGUARD_API_URL + '/health')` fulfilled successfully and returned Railway `status: OK`, connected MongoDB, and `features.sync: true`. Frontend-to-Railway connectivity is confirmed.

After adding the JWT secrets, MongoDB connected successfully, but activation validation failed because `LOCAL_COMPANY_ID` was not a valid 24-character MongoDB ObjectId. The exact Company ID must be copied from Super Admin → Companies → Details; do not use a company code, server ID, or shortened value.

After correcting the Company ID, MongoDB connected but local startup failed with `Local-server activation is invalid, expired, revoked or bound to another company/server`. The approved activation's company ID, server ID, token, status, and expiry must be checked. If the raw token was lost or the server ID differs, issue a fresh activation for the same server and both approved branches.

Activation validation subsequently passed and startup reached logging, but Node failed with `EPERM` while opening `C:\StockGuardPro\current\backend\logs\combined-2026-12-29.log`. The log directory/file permissions must be corrected before the local server can remain running.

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
| 2026-12-30 | Local MongoDB service failed with a WiredTiger `ObjectAlreadyExists`/MDB catalog fatal error; no database files were deleted. |
| 2026-12-30 | Full MongoDB data backup created at `C:\MongoDB-Backups\stockguardpro-local-20261230`; 319 files, 205.21 MB, 0 failed copies. Repair testing will use this backup only. |
| 2026-12-30 | Repair test on the backup failed with the same MongoDB 9.0.4 MDB catalog conflict (`ObjectAlreadyExists: 17: File exists`); original data remains untouched. |
| 2026-12-30 | Because local data was not required, MongoDB was switched to a new empty `data-fresh` directory. The original data directory and its backup remain preserved. MongoDB service is running. |
| 2026-12-30 | Fresh local database connects successfully, but startup activation validation fails because activation records are stored in the cloud database while validation currently searches the local database. This is an application design issue, not a Railway-data failure. |
| 2026-12-30 | Added cloud activation bootstrap: fresh local servers can validate their activation through the signed Railway sync endpoint. Committed and pushed as `0d96d40`; Railway deployment must complete before rebuilding the installer. |
| 2026-12-30 | Company server reset locally and reinstalled release `1.0.2`; restored the prior protected `.env` and release public key from the reset backup. Fixed nested `current\current` layout. Server now starts in local mode, connects to MongoDB, validates activation, starts cron jobs, and listens on port 8080. |
| 2026-12-30 | Built signed stable release `1.0.3` from the current source with the cloud activation bootstrap. Generated the ZIP, release manifest, and RSA signature; the manifest signature and archive contents were verified. |
| 2026-12-30 | Installed release `1.0.3` on the company computer under `C:\StockGuardPro`. The installer initially created `current\current`; the nested application contents were moved to `C:\StockGuardPro\current`, and `current\backend` was confirmed. |
| 2026-12-30 | Company prerequisites confirmed: Node.js `v24.22.1`, MongoDB `9.0.4` running as a Windows service, and MongoDB Database Tools `100.20.1`. |
| 2026-12-30 | Created the protected company `.env` with the approved company, branch, server, activation, local MongoDB, Railway API, port `8080`, and sync configuration. Generated unique production JWT secrets locally; no secrets were recorded in this document. |
| 2026-12-30 | Copied only the release public key to `C:\StockGuardPro\config\release-public.pem`; the private signing key was not transferred to the company computer. |
| 2026-12-30 | Registered `StockGuardPro Local Server` as a SYSTEM startup task and `StockGuardPro Update Agent` as a SYSTEM task with a 15-minute schedule. |
| 2026-12-30 | Local server startup initially failed because the company ID was not a valid 24-character MongoDB ObjectId. After correcting the ID, activation validation passed and the server connected to `stockguardpro_local`. |
| 2026-12-30 | Local health check returned `OK`: production mode, MongoDB connected, activation valid, server listening on `0.0.0.0:8080`, and `features.sync` returned `true` after the process was fully restarted. |
| 2026-12-30 | LAN commissioning has not started. Before LAN changes, the local frontend must be opened and visually confirmed at `http://127.0.0.1:8080/` on the company server. |
| 2026-12-31 | Company-isolated migration completed for Company ID `<COMPANY_ID>`; the local database contains only the commissioned company records. Existing local same-company operational records were preserved during merge. |
| 2026-12-31 | Local server health, MongoDB connection, frontend HTTP response, scheduled startup task, and Update Agent were revalidated after restoring the missing backend config directory. |
| 2026-12-31 | Cloud-to-local synchronization verified with a real online inventory action: an item created online appeared on the local/offline server. Reverse local-to-cloud synchronization still requires a separate test. |
| 2026-12-31 | Added signed local-server device presence mirroring through `/api/sync/device-presence`; Super Admin can view server/device metadata and block a LAN device. Local middleware enforces the block on the next authenticated request. |
| 2026-12-31 | Inventory operation controls now match backend authorization for employers, managers, main-stock users, and delegated `inventory.adjust` users. |
| 2027-01-02 | LAN frontend commissioning completed at `http://192.168.1.120:8080/`. The local server returned HTTP 200 and the health endpoint returned `OK` with MongoDB connected and sync enabled. |
| 2027-01-02 | Browser asset loading and action buttons were restored by correcting the local Content Security Policy: local inline event handlers are allowed and Font Awesome CDN styles are allowed. The old Node process was terminated and the scheduled local-server task was restarted. |
| 2027-01-02 | Final company-server procedure documented in `docs/COMPANY-SERVER-COMPLETION-PROCEDURE.md`. No credentials, activation tokens, sync secrets, or company records are stored in documentation. |
