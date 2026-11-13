# StockGuardPro implementation status

Updated 2026-11-13. This is a development handoff, not a production-readiness claim.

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
- Added metadata-only `PlatformAuditLog` events for platform company access changes and payment review. The new audit route is super-admin-only.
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

## Database and API impact

### Super Admin files and current boundary

- Platform backend authentication: `backend/middleware/platformAuth.js` and `POST /api/platform/auth/login`.
- Platform account model and bootstrap: `backend/models/PlatformAdmin.js` and `backend/scripts/provision-platform-admin.js`.
- Platform API and service: `backend/routes/platform.js` and `backend/services/platformService.js`.
- Platform payment/audit data: `backend/models/PlatformPayment.js` and `backend/models/PlatformAuditLog.js`.
- A separate platform login and initial dashboard are available at `frontend/platform.html` (served as `/platform.html`). It supports company overview/access changes, subscription metadata, platform payment review, and audit viewing using separate session storage and platform tokens. It does not use company login/navigation. Platform user management, plans/pricing UI, health/backup monitoring, full analytics, MFA, and support tooling remain incomplete.

To access it, configure `MONGODB_URI`, a unique `PLATFORM_JWT_SECRET` with at least 32 characters, and one-time `PLATFORM_ADMIN_EMAIL`, `PLATFORM_ADMIN_NAME`, and strong `PLATFORM_ADMIN_PASSWORD` values in `backend/.env`. Run `npm run provision:platform-admin` from the `backend` directory once, then remove/unset the bootstrap password. Open `/platform.html` on the same frontend host and sign in with that provisioned platform account. Do not use the company Employer login for this page.

- New collections/models: `PlatformAuditLog`, `ArchiveProgress`, and `Store`. Mongoose creates their indexes from model definitions; there is no data backfill in this change.
- Added `Store`; extended `Inventory`, `Receipt`, and `PriceApproval` for separate store stock, receipt source locations, stock-deduction idempotency, and cross-branch approval.
- Added archive status aggregation and employer archive frontend/API files.
- Existing archive, retention, platform payment, subscription, pre-record, and sequence models are reused.
- New/expanded platform routes: payment verification/rejection and metadata audit listing; platform company listing is paginated.
- Existing archive and pre-record routes remain in place with safer validation and confirmation behavior.
- Added employer Store CRUD at `/api/stores`, sales-scoped store options at `/api/inventory/store-options`, Store-aware inventory and receipt handling, and a manager UI/API queue for approving or rejecting cross-branch and below-price sales.
- Added archive status at `/api/archive/status`; existing archive search/retrieval and retention APIs now have an employer UI.
- JSON request body limit increased to 10 MB so a multi-item stock confirmation can include bounded base64 photos (up to eight photos per request, each image validated to 800 KB).

## Verified in this checkout

- `node --check` passed for the modified Store, inventory, receipt, and manager approval backend/frontend files.
- `npm.cmd test -- --runInBand`: 6 suites, 22 tests passed, including Store/inventory schema checks and purchase branch-resolution cases.
- `git diff --check` passed; Git emitted only line-ending conversion warnings.
- No database migration, live database write, backup restore, browser workflow, payment provider call, or real biometric-device test was performed.

The Store inventory change requires the explicit index migration in `backend/scripts/migrate-store-inventory-indexes.js` before Store inventory is used against a database that has the former warehouse/item-code unique index. Review and run it against a verified backup and staging database first; it changes indexes only and does not rewrite stock records.

`checkpoints/pre-implementation.zip` is a source-code recovery snapshot created before implementation. Its archive contains frontend and backend source (including models, routes and services), docs, and `.env.example`; it is not a MongoDB backup and does not contain the private `.env` file. It is only needed if you want to restore the earlier source snapshot.

## Still incomplete

- The separate Super Admin dashboard/navigation and platform-user management are not implemented. Platform routes are API-only.
- Super Admin privacy has not been audited across every company API, report, search, export, and notification route. Do not treat the current audit as proof of complete financial privacy.
- Platform login history, failed-login monitoring, MFA, detailed health/backup monitoring, support tooling, and platform settings are incomplete.
- Employer subscription UI, plan/billing-cycle selection, payment-evidence upload, provider webhooks, and automatic recurring payment integrations are incomplete. Provider payments must not be activated by frontend status alone.
- Subscription expiry/grace/read-only access is not enforced throughout company write APIs.
- Archive records are copied, not removed from operational collections. Unified active-plus-archive reporting, archive storage accounting, automatic retry controls, complete dependency review, and background failure notifications remain outstanding.
- Backup is still a local `mongodump` script; external encrypted storage, automated schedules/retention, status UI, and staged restore verification remain outstanding.
- Direct warehouse supply still enters inventory immediately; the requested manager/employer approval stage for direct supply needs a dedicated workflow.
- Physical fingerprint/face enrollment requires a selected compatible terminal/provider. WebAuthn/passkeys rely on deployment HTTPS and RP configuration; they are not fingerprint templates.
- Stores now have separate entities and inventory. Offices remain branch types rather than inventory locations. Cross-branch sales are sent through the existing manager approval queue; transfers between Stores and Warehouses still use the existing warehouse-only withdrawal workflow and need a separate extension.
- Capacity estimates, actual collection measurements, workload benchmarks, Atlas tier recommendations, and broad tenant-isolation/security testing have not been performed.
- External payment, object-storage, email, WhatsApp group delivery, AI, and biometric credentials/services remain deployment configuration work.

## Deployment notes

- Keep the existing environment secrets private. Production requires a unique `PLATFORM_JWT_SECRET` in addition to company JWT secrets.
- Run the backend test suite before deployment and exercise payment review and stock confirmation against a staging database.
- New indexes/collections should be reviewed on staging before production traffic. Do not run archive or restore operations against production without a tested recovery procedure.
- The 10 MB JSON limit supports product-photo payloads but increases request memory exposure; production rate limits and reverse-proxy request-size limits should be configured consistently.
