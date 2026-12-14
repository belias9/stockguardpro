# StockGuardPro Local Server and Cloud Synchronization Guide

This guide explains how a company requests, activates, installs, and operates a StockGuardPro local server. It also explains how branches are authorized and how the current synchronization design works.

## 1. Operating model

StockGuardPro has two server modes:

| Mode | Database | Main purpose |
|---|---|---|
| Cloud | Central MongoDB/Atlas database | Company-wide access, central administration, backups, and online operation |
| Local | MongoDB running at the company location | LAN operation during internet outages and local transaction capture |

The local server runs the same backend business logic as the cloud server, but starts with `APP_MODE=local`. Devices on the approved LAN open the local server address in their browser. Windows computers should use Ethernet where possible; phones and tablets can use the same authorized network through Wi-Fi.

The local server is not a separate company account. It is an authorized installation belonging to one existing company and a defined list of that company’s branches.

## 2. Requirements before requesting activation

The company should have:

1. An active StockGuardPro company account.
2. At least one active branch already created in the company account.
3. An eligible subscription: trial, active, or grace period.
4. A Windows computer or server that will remain powered on during local operation.
5. A fixed local IP address or DHCP reservation for that computer.
6. MongoDB installed locally, or an approved local MongoDB deployment.
7. A LAN router or switch connecting the branch devices.
8. The local server computer’s hardware/server identifier.
9. A secure backup plan for the local database.

Do not copy the cloud MongoDB URI into the local server’s `MONGODB_URI_LOCAL`. The local server must use a separate local database. The cloud URI remains in `MONGODB_URI` for cloud mode.

## 3. Requesting a local-server activation

### Company/employer procedure

1. Sign in as the company employer.
2. Open the local-server or company settings area.
3. Enter a recognizable server name, for example `Douala Main Office Server`.
4. Enter the registered server ID. This must identify the physical computer that will run the local server.
5. Select every branch that this server is allowed to serve.
6. Submit the activation request.
7. Keep the request ID and server ID for the Super Admin review.

The existing protected endpoint is:

```text
POST /api/company/local-server-activation/request
```

The request must contain a server name, server ID, and at least one branch ID. The backend verifies that every requested branch belongs to the authenticated company and is active.

### Super Admin procedure

1. Open the Platform Super Admin dashboard.
2. Review pending local-server activation requests.
3. Confirm the company identity and subscription eligibility.
4. Confirm that the server ID belongs to the company’s approved installation.
5. Confirm the requested branch list.
6. Approve the request and issue an activation token with an expiry period.
7. Give the raw activation token to the company through a secure channel. Do not send it in a public chat or commit it to Git.

Only a Super Admin can issue or revoke a local-server activation token. The platform stores a hash of the token, not the raw token. The raw token is returned only at issuance and must be placed in the approved local server’s private `.env` file.

The platform approval endpoint is:

```text
POST /api/platform/local-server-activations/:activationId/approve
```

The token is bound to the company, server ID, allowed branches, activation status, and expiry date. A revoked, expired, or cross-company token cannot start a local server.

## 4. How many branches can use one local server?

There is no fixed numeric branch limit in the activation model. One activation contains an array of `allowedBranches`, so one authorized local server can serve multiple branches belonging to the same company.

The practical limit depends on:

- LAN quality and distance between branches.
- Whether the branches are on the same routed private network or VPN.
- Server CPU, RAM, disk speed, and MongoDB capacity.
- Number of simultaneous devices and transactions.
- Reliability of the network connection between the branches.

The server must never serve branches from another company. Each request is checked against the authorized company and allowed branch list. Employees remain restricted to their own branch; managers can use only their assigned/managed branches; employers can select permitted company branches.

If branches are not on the same trusted network, do not expose MongoDB directly to the internet. Use separate approved local servers or a secure private network/VPN design.

## 5. Local server installation

### Install software

On the approved Windows server computer:

1. Install Node.js 22 or a newer supported LTS release.
2. Install MongoDB Community Server or use the company-approved local MongoDB installation.
3. Download the StockGuardPro repository from the approved Git source.
4. Open PowerShell in the project’s backend directory.
5. Install backend dependencies:

```powershell
npm.cmd install
```

### Create the local environment file

Copy `backend/.env.example` to `backend/.env` and set local values. The local `.env` must never be committed to GitHub.

Minimum local values:

```env
NODE_ENV=production
HOST=0.0.0.0
PORT=5000
APP_MODE=local

MONGODB_URI_LOCAL=mongodb://127.0.0.1:27017/stockguardpro_local

LOCAL_COMPANY_ID=the_company_object_id
LOCAL_SERVER_ID=the_registered_server_id
LOCAL_ACTIVATION_TOKEN=the_private_token_issued_by_super_admin
LOCAL_ACTIVATION_REQUIRED=true

CLOUD_API_URL=https://stockguardpro-api.onrender.com/api
SYNC_SECRET=the_same_long_secret_configured_for_the_cloud_sync_service
SYNC_ENABLED=true
SYNC_INTERVAL_MS=30000

JWT_SECRET=unique_local_secret_at_least_32_characters
JWT_REFRESH_SECRET=different_unique_local_secret_at_least_32_characters
PLATFORM_JWT_SECRET=unique_platform_secret_at_least_32_characters
```

The cloud and local servers must use compatible synchronization configuration. The sync secret must be long, private, and identical on the approved local/cloud pair. Do not reuse JWT secrets as the sync secret.

### Start the local server

From `backend`:

```powershell
npm.cmd run start:local
```

At startup the server:

1. Loads local mode.
2. Connects to `MONGODB_URI_LOCAL`.
3. Validates the company ID, server ID, activation token, status, expiry, and company binding against the cloud activation record.
4. Loads the authorized branch list.
5. Starts the normal StockGuardPro backend and synchronization worker.

If activation validation fails, the server must stop. Do not bypass this check by changing the company or branch environment values.

## 6. Device access over the LAN

Find the local server computer’s LAN IP, for example `192.168.1.25`. From a connected desktop or phone, open:

```text
http://192.168.1.25:5000
```

Windows firewall must allow inbound TCP traffic on the chosen port from the company’s private network only. Do not open port 5000 publicly on the router.

Recommended device setup:

- Desktop/laptop: connect through Ethernet and create a browser shortcut to the local URL.
- Android phone: open the local URL in Chrome, then choose **Add to Home screen**.
- Tablet: use the same Wi-Fi network and add the local URL to the home screen.
- Every user must sign in with their own StockGuardPro account; do not share employer credentials.

The local URL should be replaced with HTTPS before using the system across an untrusted network. For a private LAN, network access must still be restricted by firewall and router rules.

## 7. Branch selection on a shared local server

The company selects a branch through the normal branch context. The frontend sends the selected branch in the `X-Branch-Id` header.

The backend then checks:

1. The branch belongs to the authenticated company.
2. The branch is active.
3. The branch is included in `LOCAL_ALLOWED_BRANCH_IDS` from the approved activation.
4. The employee or manager has permission for that branch.

A branch being present on the same server does not grant every employee access to it. Server authorization and user authorization are separate checks.

## 8. Local-to-cloud synchronization

The current implementation is primarily local-to-cloud:

1. A business operation is written to the local MongoDB database.
2. The offline synchronization plugin creates a `SyncQueue` record in local mode.
3. The queue preserves the action, entity type, company, branch, payload, local ID, attempt count, and status.
4. The worker checks the cloud health endpoint every configured interval.
5. When internet returns, the worker signs each payload with HMAC using `SYNC_SECRET`.
6. The local server sends the signed payload to the cloud `/api/sync/receive` endpoint.
7. The cloud verifies the signature, company, branch, entity, and payload scope.
8. The cloud applies the create/update/delete operation and records the local ID for idempotency.
9. A successful retry is marked `synced`.
10. Temporary errors remain pending for retry; repeated failures become failed; data conflicts become conflict records.

The same local transaction remains in the local database even when the internet is unavailable. A server restart does not intentionally discard pending queue entries.

The cloud endpoint rejects:

- Missing or invalid sync headers.
- Invalid HMAC signatures.
- Payloads for another company.
- Payloads for another branch.
- Unknown entity types.
- Duplicate local IDs that were already synchronized.
- Revision mismatches that indicate a conflict.

Managers and employers can inspect synchronization status, pending items, failed items, and conflicts through the synchronization controls. They can retry failed items and select a conflict resolution.

## 9. Conflict handling

Conflicts are not silently overwritten. The available outcomes are:

- `accept_local`: retry the local payload against the cloud record.
- `keep_server`: apply the saved cloud snapshot to the local record where supported.
- `dismiss`: mark the conflict reviewed without applying either copy.

An employer or authorized manager should review the affected receipt, inventory, attendance, accounting, or transfer record before choosing a resolution. Important financial and stock conflicts should be reconciled against the source documents.

## 10. Cloud-to-local behavior and implementation status

The current synchronization code exposes a cloud receiver and a local outbound queue. It does not yet provide a general automatic cloud-to-local replication worker for every cloud-side change.

Therefore:

- Local transactions can queue and push to the cloud when connectivity returns.
- Cloud-originated changes are not automatically downloaded into every local database by a general pull process.
- Branch and company data must not be assumed to be identical between cloud and local until a pull/snapshot mechanism is implemented and tested.

The safe future cloud-to-local implementation should:

1. Add a signed cloud change feed or branch-scoped export endpoint.
2. Track a per-company/per-branch cursor or change sequence.
3. Download only records authorized for the activation’s company and branches.
4. Apply records transactionally to the local database.
5. Preserve local unsynchronized writes and detect revision conflicts before applying cloud changes.
6. Use idempotency keys so reconnects do not duplicate records.
7. Record every pull, rejection, conflict, and retry in the synchronization audit trail.
8. Provide a manager/employer control to inspect the last successful pull and force a safe resync.

Until that work is completed and load-tested, the local server should be treated as a local transaction capture system with secure outbound synchronization, not as a fully bidirectional database replica.

## 11. Monitoring and daily operation

The responsible manager should check daily:

1. Local server process is running.
2. Local MongoDB is running.
3. The local server can be opened from an Ethernet computer and Wi-Fi phone.
4. `/health` reports a connected local database.
5. Synchronization status has no growing failed or conflict queue.
6. The cloud dashboard contains synchronized sales, receipts, inventory movements, attendance, and transfers.
7. Backups completed successfully.

Before shutting down the local server, allow the queue to flush while internet is available. If the server must be shut down offline, leave it running long enough after restart for the queue worker to recover and retry.

## 12. Backups and recovery

Local and cloud databases require separate backup procedures. A local backup is not a substitute for a cloud backup.

At minimum:

- Back up the local database to protected storage.
- Back up the cloud database using the approved cloud backup process.
- Encrypt backup files and restrict access to authorized administrators.
- Test restoration on a non-production database.
- Keep the activation token and `.env` outside backup folders accessible to general staff.
- Never upload `.env`, database credentials, JWT secrets, or activation tokens to GitHub.

If a local server is replaced, request a new registered server ID or follow the Super Admin re-registration process. Do not copy a token to an unregistered computer.

## 13. Revocation and deactivation

The Super Admin can revoke an active activation. Revocation prevents a new local startup validation from succeeding and stops the server from being an authorized company server after its current credentials are invalidated.

The company should request revocation when:

- The computer is stolen or permanently retired.
- The server ID changes.
- The company changes its approved branch list.
- The company no longer qualifies for local-server access.
- The activation token may have been exposed.

To change branches, submit an updated request and have the Super Admin issue a new allowed-branch configuration. Do not manually edit the activation database record.

## 14. Troubleshooting

### Activation is invalid

Check `LOCAL_COMPANY_ID`, `LOCAL_SERVER_ID`, and `LOCAL_ACTIVATION_TOKEN`. Confirm the activation is active and has not expired or been revoked. Confirm the token belongs to this company and server.

### MongoDB connection fails

Confirm MongoDB is running locally and that `MONGODB_URI_LOCAL` points to the local database. Do not use the Atlas URI in local mode.

### Devices cannot open the system

Confirm the server uses `HOST=0.0.0.0`, the Windows firewall allows the private LAN port, both devices are on the same network, and the correct LAN IP is being used.

### Synchronization remains offline

Check `CLOUD_API_URL`, internet access, cloud `/health`, `SYNC_SECRET`, and the local queue status. A failed or conflict item requires review; it should not be deleted to hide the problem.

### A branch is rejected

Confirm the branch is active, belongs to the company, was included in the Super Admin activation, and the employee/manager has permission to use it.

## 15. Current implementation summary

Already implemented:

- Company activation request.
- Super Admin eligibility check and token issuance.
- Hashed activation-token storage.
- Company/server binding.
- Expiry and revocation fields.
- Multiple allowed branches for one company activation.
- Local startup validation.
- Local MongoDB selection.
- HMAC-signed local-to-cloud synchronization.
- Queue retry, idempotency, failure, and conflict states.
- Branch and company scope checks.

Still requiring separate production implementation and verification:

- A complete automatic cloud-to-local change feed/pull worker.
- Production-scale multi-branch LAN/VPN testing.
- Device registration and monitoring for every LAN client.
- HTTPS certificate management for local installations.
- Formal installer/service auto-start for Windows.
- Tested backup restoration at each company location.

The local server should not be marketed as fully bidirectional synchronization until the cloud-to-local pull mechanism and the production acceptance tests are complete.
