# StockGuardPro Production Release Setup

Last updated: 2026-12-27

## Current objective

Prepare a signed, transferable Windows production package for StockGuardPro and allow the Super Admin to assign approved updates to selected company servers.

## Completed implementation

- Added versioned production release packaging.
- Added RSA release signing and signature verification.
- Added separate application, configuration, backup, log, staging, and updater directories.
- Added Windows production installer scripts.
- Added protected company environment generation.
- Added Windows startup task registration.
- Added an automatic update agent that checks every 15 minutes.
- Added package SHA-256 verification.
- Added MongoDB backup before installation.
- Added health/version validation after installation.
- Added rollback to the previous application version when installation fails.
- Added cloud update-agent authentication using the existing local-server activation and `SYNC_SECRET`.
- Added Super Admin software release creation, approval, assignment, scheduling, pause, cancellation, and status reporting.
- Added release version reporting through `/api/health`.

## Git status

The implementation was committed and pushed only after explicit approval.

Commits:

- `c70bb5a` — Add signed production releases and remote update agent
- `f36de45` — Track production local server launcher

Future pushes require explicit approval.

## Translation work and current state

- The translation overhaul initially caused the online frontend to stop rendering because text nodes were treated as HTML elements.
- Fixed the text-node handling in commit `961516f` (`Fix frontend language initialization`).
- At the user's request, restored `frontend/js/core/i18n.js`, `frontend/js/core/router.js`, and `frontend/partials/layout/topbar.html` to their pre-overhaul versions in commit `03e5f6f` (`Revert frontend translation overhaul`). This revert was pushed.
- Google Cloud Translation code and its setup guide were removed at the user's request. No Google API key was supplied or configured.
- LibreTranslate was reviewed as a no-per-character-fee option when self-hosted. It still requires hosting/maintenance and may provide less consistent translations. No online translation provider integration is currently present in the working tree.
- Full page/modal translation remains unimplemented beyond the pre-existing language system.

## Release signing keys

Generated outside the repository:

```text
C:\StockGuardProReleaseKeys\stockguardpro-release-private.pem
C:\StockGuardProReleaseKeys\stockguardpro-release-public.pem
```

The private key must remain outside GitHub and outside every client server. Only the public key is installed on client servers.

## Fresh release

The previous generated release artifacts were removed so the bundled French translation can start a clean `1.0.1` release. Build the ZIP, manifest, and signature locally with the existing private key, upload those three files to the release host, and create/approve the release record in the Super Admin console before assigning it to a company.

## New-server installation status

The first test server is a fresh Windows server with no previous StockGuardPro installation.

Prerequisites to complete on that server:

```powershell
node --version
mongod --version
mongodump --version
```

Required tools:

- Node.js 22.x LTS.
- MongoDB Community Server.
- MongoDB Database Tools, including `mongodump`.

## Next approved workflow

1. Install and verify Node.js and MongoDB on the fresh server.
2. Obtain the company ID, branch ID, server ID, and one-time local activation token through the existing local-server activation workflow.
3. Download and extract the fresh `StockGuardPro-v1.0.1.zip` into a temporary folder on the server.
4. Run `deployment/installer/Install-Production.ps1` into a new `C:\StockGuardPro` directory.
5. Copy only `stockguardpro-release-public.pem` into `C:\StockGuardPro\updater\`.
6. Generate `C:\StockGuardPro\config\.env` without overwriting an existing file.
7. Preview and then register the Windows server and update-agent scheduled tasks.
8. Test `http://127.0.0.1:8080/api/health`.
9. Assign release `1.0.1` only to this test company.
10. Confirm the update-agent check, download, backup, installation, health check, and status report.
11. Assign future releases to additional companies only after the test succeeds.

## Important environment values

`CLOUD_API_URL` must be the cloud backend API URL, ending in `/api`. It is not the Vercel frontend URL.

Example:

```text
CLOUD_API_URL=https://your-backend-domain.example/api
```

The local configuration must use the existing authentication names:

```text
LOCAL_COMPANY_ID=
LOCAL_SERVER_ID=
LOCAL_ACTIVATION_TOKEN=
SYNC_SECRET=
MONGODB_URI_LOCAL=
BRANCH_ID=
```

## Verification results

- JavaScript syntax checks passed.
- PowerShell parser checks passed for the release, installer, and updater scripts.
- Focused platform/security regression tests passed: 10 tests.
- Full backend suite: 43 of 45 suites passed. Two unrelated existing AI/predictive-analytics expectation tests remain failing.

