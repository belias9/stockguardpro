# StockGuardPro implementation status

Updated 2026-11-14. This is a development handoff, not a production-readiness claim.

## Analytics Administration update (2026-11-14)

The Analytics Administrator role is implemented in this checkout: platform overview, searchable/paginated company management and metadata-only details, platform account management, explicit backend role permissions, subscription status/history/extension, platform payment review/export, and searchable/exportable platform audit logs. Platform login now uses tracked server-side sessions with an HttpOnly, SameSite=Strict cookie. New platform accounts receive a one-time temporary password and must change it at first login. Company suspension/reactivation requires a reason and never deletes company records.

New models: `PlatformSession` (hashed JWT session ID, IP/user-agent metadata, expiry and revocation) and `PlatformSubscriptionHistory` (plan/status snapshots and administrator reason). Existing roles are Analytics Administrator, Operations Administrator, Billing Manager, Support Agent, Technical Administrator, and Auditor; the legacy `support` role remains mapped to limited support permissions. Run `npm run migrate:platform-admin-role` once for databases created before this role change. Existing platform JWTs without tracked session IDs must sign in again after deployment. Review collection indexes on staging; Mongoose model indexes include a TTL index for expired platform sessions.

Original Phase 1 verification was 11 Jest suites / 40 tests. The latest expanded suite is 12 suites / 49 tests. Direct API permission denials, tracked HttpOnly session login/revocation, payment review behavior and role/task checks are covered. An isolated local runtime smoke check returned HTTP 200 for `/platform.html` and HTTP 401 for an unauthenticated protected platform endpoint. No authenticated browser workflow, payment-provider test, refund workflow, or full financial privacy audit has been performed.

Phase 2–4 now has real platform APIs and dashboard sections for plans, analytics, company support tickets/replies/internal notes, announcements, incidents, feature flags, integrations, releases, API-client metadata, data requests, feedback, health, database/storage, archive and local backup metadata, security sessions, and settings. Several sections remain operational foundations rather than complete production services; see `CURRENT-STATE-AND-NEXT-STEPS.md` for precise external dependencies and acceptance work. Subscription-history snapshots begin with newly tracked changes; there is no backfill. Subscription access-policy values are not enforced across every company write API. Provider webhooks and refunds are not connected.

## Architecture reviewed

- Vanilla JavaScript, HTML, and CSS frontend with role-aware navigation and offline sync.
- Node.js/Express API, Mongoose models, MongoDB persistence, Socket.IO, and scheduled jobs.
- Company authentication uses JWT and employer/employee roles, employee functions, company scopes, and branch checks.
- Platform accounts use separate `PlatformAdmin` authentication and a separate `/api/platform` route tree.
- Business records are company-scoped; inventory is warehouse-based and branches can be store, warehouse, office, or mixed.
- Purchasing uses buyer pre-records followed by stock confirmation. Inventory, receipts, accounting, salary, attendance, audit, WhatsApp, and synchronization modules already exist.

## Work present in this checkout

This checkout already contained uncommitted development across inventory, cartons, sequential identifiers, biometric/passkey support, subscriptions, platform admin, archive, and language settings before this continuation began. Those changes were preserved.

Changes made during this continuation:

- Removed duplicate platform route registration and duplicate platform-secret validation.
- Added platform subscription payment approval/rejection endpoints. Verification checks company/subscription association, payment currency, configured price when one exists, and pending state before activating the subscription.
- Added metadata-only `PlatformAuditLog` events for platform company access changes and payment review. The audit route is restricted to the Analytics Administrator role.
- Added pagination to the platform company list.
- Enforced company suspension against existing JWT sessions in `protect`.
- Added carton-aware direct stock entry and purchase confirmation image capture for main stock personnel. Selling-price edits are rejected by the backend unless the user is an employer or manager.
- Restricted stock entry and purchase confirmation to employers or designated main-stock employees; removed the manager “Enter Purchases” navigation link.
- Made purchase confirmation claim the pre-record before processing, track movement references to make partial retries idempotent, calculate weighted average cost when stock is added, and release confirmations stuck for over an hour through a scheduled recovery task.
- Made pre-record edits recalculate carton quantities and costs correctly, generated sequential item/pre-record/receipt codes, and prevented buyer-supplied selling prices from being applied.
- Expanded archive categories, bounded archive search, added payload integrity checks on storage and retrieval, retention-setting validation, schedule handling, per-category scan progress, and a check that prevents archiving records with unresolved local sync queue entries.
- Added Stores as a distinct company/branch entity with employer CRUD and independent per-store inventory. Inventory items can belong to exactly one Store or Warehouse; sales receipts capture the selling Store and each item's originating location. Finalized receipts deduct stock, cancellations return it, and cross-branch sales enter manager approval.
- Added an employer archive page for retention settings, archive scan status, paginated historical search, record retrieval, and JSON downloads. Employer scope is enforced by the archive routes and services.
- Fixed purchase pre-record creation for company-wide Employers: its branch now comes from the selected destination Warehouse. Employee purchases require the Warehouse to belong to their assigned branch, with a clear authorization error when the employee has no branch.
- Added the Employer subscription page for current plan/status/trial/expiry, configured plans and currencies, manual payment references, and platform payment history. Provider checkout, evidence upload, and plan-change workflows remain external/incomplete.
- Completed the local Analytics Administrator auth setup: generated a private `PLATFORM_JWT_SECRET`, provisioned the first platform administrator, verified platform login, and removed the plaintext bootstrap password from `backend/.env`. The local login identifier is in the ignored `.env`; do not copy credentials into source control.
- Configured the existing Express backend to serve the existing frontend and API from one local origin. No additional frontend server is required.
- Added Employer passkey enrollment status and revocation for employee devices. Employees can enroll from Attendance or the policy page; policy acknowledgments now require an enrolled passkey and record an audit event. The app stores public-key credentials only; device fingerprint/face data stays on the device.
- Restricted stock entry, edit, adjustment, and pending purchase confirmation controls to Employers and designated Main Stock Personnel in both inventory screens. Ordinary Stock Personnel have an explanation and view-only controls. Disabling the stock function removes the main-stock designation.
- Fixed End-of-Day inventory alerts to show the source Store or Warehouse, and corrected the shared structure-value report to handle Store inventory without a null Warehouse error.
- Fixed employee policy navigation so the policy page stays open unless the employee just completed a blocking acknowledgment.
- Repaired the inventory edit Save handler, which had been reading user-management form controls. Added a separate, audited selling-price update API and UI available to Employers and Managers; it does not grant Managers stock-entry or adjustment rights.
- Replaced shareholder JSON editing with an add/remove form for owner name, email, share count, ownership %, and voting %. Existing governance records load into the form and remain in the same API format.
- Added shared attendance-device setup with per-device branch coverage. The employer must open the Employer attendance page on the selected phone before starting employee passkey enrollment; the employee then completes the WebAuthn prompt on that phone. Added an employee-ID kiosk page for check-in/out and the compatible terminal enrollment queue and callback API as the person-specific biometric path.
- Added an employer-only, company-scoped active-device list route (`GET /api/devices`) and connected the Attendance setup page to it. Shared phones are now saved as shared devices and owner assignment is validated against the selected attendance branches.
- Added API and UI status for shared-phone credentials and terminal enrollment requests, including credential revocation.
- Added platform workspace records, permission-guarded CRUD APIs, company-scoped support ticket submission/replies, internal-note filtering, plan editing and analytics routes.
- Added platform health/security/settings endpoints using runtime and MongoDB metadata only; external backup isolation, provider health and secrets are not asserted as healthy.
- Added Employer fiscal-period creation/closure and close-period posting checks. Added immutable, reasoned journal reversals with balanced compensating entries.
- Added the Employer/employee Support Centre and expanded platform sections in their existing app entry points.
- Latest backend test result: 13 suites and 52 tests passed, including leave-request boundaries.

## Database and API impact

### Analytics Administration files and current boundary

- Platform backend authentication: `backend/middleware/platformAuth.js` and `POST /api/platform/auth/login`. Sessions are stored as hashed identifiers and passed to the browser in an HttpOnly cookie.
- Platform account model and bootstrap: `backend/models/PlatformAdmin.js` and `backend/scripts/provision-platform-admin.js`.
- Platform API and service: `backend/routes/platform.js` and `backend/services/platformService.js`.
- Platform payment/audit data: `backend/models/PlatformPayment.js` and `backend/models/PlatformAuditLog.js`.
- A separate platform login and dashboard are available at `frontend/platform.html` (served as `/platform.html`). It supports overview, companies/details, platform administrators, role display, subscriptions, platform payment review/export, audit, analytics, plans, support, announcements, incidents, feedback, data requests, feature flags, integrations, releases/API metadata, system health, backup/archive metadata, security sessions and safe settings display. It does not use company login/navigation. Production MFA, live provider webhooks, external backup/restore, historical health monitoring and complete provider-backed workflows remain incomplete.

To access it, configure `MONGODB_URI`, a unique `PLATFORM_JWT_SECRET` with at least 32 characters, and one-time `PLATFORM_ADMIN_EMAIL`, `PLATFORM_ADMIN_NAME`, and strong `PLATFORM_ADMIN_PASSWORD` values in `backend/.env`. Run `npm run provision:platform-admin` from the `backend` directory once, then remove/unset the bootstrap password. Open `/platform.html` on the same frontend host and sign in with that provisioned platform account. Do not use the company Employer login for this page. If the existing platform admin password is lost, set the admin email and a new temporary password in the private environment, run `npm run reset:platform-admin` from `backend`, then immediately remove the temporary password; all platform sessions will be revoked and a password change is required. Existing platform bearer-token sessions created before this update are not accepted; sign in again.

- New collections/models include `PlatformAuditLog`, `PlatformSession`, `PlatformSubscriptionHistory`, `PlatformWorkspaceRecord`, `FiscalPeriod`, `ArchiveProgress`, and `Store`. Mongoose creates their indexes from model definitions; there is no subscription-history backfill.
- Added `Store`; extended `Inventory`, `Receipt`, and `PriceApproval` for separate store stock, receipt source locations, stock-deduction idempotency, and cross-branch approval.
- Added archive status aggregation and employer archive frontend/API files.
- Existing archive, retention, platform payment, subscription, pre-record, and sequence models are reused.
- New/expanded platform routes: platform user/session management, company details/status/search/filtering, subscription listing/history/extension/status, payment review/filter/export, and audit search/export.
- Existing archive and pre-record routes remain in place with safer validation and confirmation behavior.
- Added scoped Employer APIs to view employee passkey metadata and revoke a passkey, plus policy passkey challenge/verification routes.
- Existing policy acknowledgments now record passkey verification metadata for new employee acknowledgments. Existing acknowledgments remain intact; no bulk migration is needed.
- The backend serves the frontend at `http://localhost:5000` and platform login at `/platform.html`.
- Added employer Store CRUD at `/api/stores`, sales-scoped store options at `/api/inventory/store-options`, Store-aware inventory and receipt handling, and a manager UI/API queue for approving or rejecting cross-branch and below-price sales.
- Added archive status at `/api/archive/status`; existing archive search/retrieval and retention APIs now have an employer UI.
- Added selling-price update route at `PATCH /api/inventory/:id/selling-price` and shared phone/terminal attendance enrollment and kiosk routes under `/api/attendance`.
- Added `BiometricEnrollment` to track terminal enrollment requests, completion, failure, branch, employee, and device. Added shared-device branch scopes to `Device` and device-scoped attendance passkeys to `User`.
- Added `frontend/attendance-kiosk.html` for shared-phone attendance. The Employer Attendance page configures the shared device and branches, enrolls by employee ID when open on that device, and shows enrollment status.
- JSON request body limit increased to 10 MB so a multi-item stock confirmation can include bounded base64 photos (up to eight photos per request, each image validated to 800 KB).

## Verified in this checkout

- Analytics Administration: latest `npm.cmd test -- --runInBand` passed 13 suites and 52 tests. Direct API tests confirmed support cannot read platform payments, Billing Manager cannot create platform accounts, Auditor cannot approve payments, and Technical Admin cannot open company details.
- Platform dashboard runtime smoke check on an isolated local port: `/platform.html` and `/js/pages/platform/platformApp.js` returned HTTP 200; `/api/platform/companies` returned HTTP 401 without a session. The test server was stopped after the check.

- `node --check` passed for the modified attendance, device, inventory, governance, and kiosk JavaScript files.
- Role/task tests cover permitted and denied active functions, delegated permission disablement, main-stock gating, Employer kiosk attendance context, and double-entry reversals.
- `git diff --check` passed; Git emitted only line-ending conversion warnings.
- Local runtime check after starting the unified backend: `/api/health` returned `OK` with MongoDB connected; `/`, `/attendance-kiosk.html`, and `/platform.html` returned HTTP 200.
- Device-list page URL mismatch found during runtime inspection was corrected. The employer-only `/api/devices` route is now used by attendance setup.
- No company business records were changed, and no migration script, backup restore, authenticated browser workflow, payment provider call, or real biometric-device test was performed. Depending on environment configuration, Mongoose may create declared model indexes at startup.

The Store inventory change requires the explicit index migration in `backend/scripts/migrate-store-inventory-indexes.js` before Store inventory is used against a database that has the former warehouse/item-code unique index. Review and run it against a verified backup and staging database first; it changes indexes only and does not rewrite stock records.

`checkpoints/pre-implementation.zip` is a source-code recovery snapshot created before implementation. Its archive contains frontend and backend source (including models, routes and services), docs, and `.env.example`; it is not a MongoDB backup and does not contain the private `.env` file. It is only needed if you want to restore the earlier source snapshot.

## Still incomplete

- Phase 2–4 platform sections exist, but they are not all complete production services. Some use a shared platform workspace record schema; provider integrations, operational email delivery, deeper workflow forms, historical health snapshots, and complete browser acceptance remain open.
- Platform privacy has not been audited across every company API, report, search, export, and notification route. Do not treat the current audit as proof of complete financial privacy.
- Company-user failed-login monitoring is not available in the platform dashboard. Platform-admin login outcomes, last login, sessions, and session revocation are recorded; MFA and security alerts remain incomplete.
- Employer subscription status/plan display and manual reference submission are implemented. Plan/billing-cycle changes, payment-evidence file upload, provider webhooks, and automatic recurring payments remain incomplete. Provider payments must not be activated by frontend status alone.
- Subscription expiry/grace/read-only access is not enforced throughout company write APIs.
- Archive records are copied, not removed from operational collections. Unified active-plus-archive reporting, archive storage accounting, automatic retry controls, complete dependency review, and background failure notifications remain outstanding.
- Backup is still a local `mongodump` script; external encrypted storage, automated schedules/retention, status UI, and staged restore verification remain outstanding.
- Direct warehouse supply still enters inventory immediately; the requested manager/employer approval stage for direct supply needs a dedicated workflow.
- Physical fingerprint/face enrollment requires a selected compatible terminal/provider. WebAuthn/passkeys rely on deployment HTTPS and RP configuration; they are not fingerprint templates. On a shared phone the employer must open the attendance setup page on the phone before enrolling an employee so the passkey is created by that phone's browser.
- Shared phone passkeys are device-user verification, not person-specific biometrics: the browser cannot report whose fingerprint or face unlocked the phone. Do not use the shared-phone option as payroll-grade identity proof. The device vendor adapter is still required for person-specific terminal enrollment; no vendor hardware was available for end-to-end verification.
- Stores now have separate entities and inventory. Offices remain branch types rather than inventory locations. Cross-branch sales are sent through the existing manager approval queue; transfers between Stores and Warehouses still use the existing warehouse-only withdrawal workflow and need a separate extension.
- Capacity estimates, actual collection measurements, workload benchmarks, Atlas tier recommendations, and broad tenant-isolation/security testing have not been performed.
- External payment, object-storage, email, WhatsApp group delivery, AI, and biometric credentials/services remain deployment configuration work.

## Deployment notes

- Keep the existing environment secrets private. Production requires a unique `PLATFORM_JWT_SECRET` in addition to company JWT secrets.
- Run the backend test suite before deployment and exercise payment review and stock confirmation against a staging database.
- New indexes/collections should be reviewed on staging before production traffic. Do not run archive or restore operations against production without a tested recovery procedure.
- The 10 MB JSON limit supports product-photo payloads but increases request memory exposure; production rate limits and reverse-proxy request-size limits should be configured consistently.
