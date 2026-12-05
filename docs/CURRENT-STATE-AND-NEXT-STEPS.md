# StockGuardPro — current state and next steps

Updated: 2026-11-14

This note records the work in the current development pass. It is a handoff and verification summary, not a production-readiness certification.

## Present state

### Analytics Administration and platform operations

- Platform administration stays separate from company-user authentication and the Employer dashboard.
- Platform sessions use an HttpOnly, same-site cookie, server-side session records, session revocation, temporary-password change enforcement, and named platform roles.
- The platform dashboard includes the Phase 1 sections (overview, companies/details, platform administrators, role definitions, subscriptions, platform payments, audit logs) and expands them with analytics, usage summaries, configurable plans, support tickets, announcements, incidents, feedback, data requests, feature flags, integrations, releases, API-client records, system health, security sessions, and platform settings.
- Backend permissions gate each platform route. Customer-company financial records are not part of the platform workspace. Support-ticket comments marked internal are filtered from company ticket views.
- Platform analytics read company registration, subscription and platform-payment metadata. Revenue values refer to payments made to StockGuardPro; no company accounting statements are included.
- Platform plan CRUD keeps XAF, XOF and USD separate. Plan changes are audited; existing subscription documents keep their stored plan reference.
- Platform administrators with `subscription.manage` can now change an active subscription to another active plan with a reason. The new plan's features and numeric limits are read from the subscription's plan reference; the operation is recorded in subscription history and audit logs. It does not delete company data or bypass unpaid access states.
- System health reports live process memory/CPU accounting, uptime, MongoDB database statistics where available, local backup files detected, archive counts by record type, archive-job error counts and configured-provider flags. It does not expose URIs, credentials or company archive payloads.
- The Analytics Administration frontend has a role command centre with dedicated navigation for company operations, commercial control, service desk, security/governance, infrastructure and platform-team administration. The overview includes module cards with direct links into each workspace; individual sections retain their own filters, forms, tables, charts and permission-aware actions.

### Attendance and roles

- The Employer attendance page can enroll the Employer account on a selected shared phone. The Employer signs in on that phone, selects the configured device and completes WebAuthn enrollment. The Employer can also initiate employee passkey enrollment; employee IDs remain bound to their own account and that phone.
- The attendance kiosk accepts an employee ID or Employer email, requires a registered passkey, selected device and permitted branch, and records Employer attendance separately from employee totals.
- WebAuthn stores public-key credentials and verification counters, not fingerprint or face templates. A normal browser cannot tell StockGuardPro which person supplied the local fingerprint/face. It verifies the local authenticator for the account selected. Person-specific biometric matching requires a compatible biometric terminal and its vendor adapter; the adapter routes and enrollment requests are present, but no physical terminal was available for hardware verification.
- Employee function grants, delegated task permissions, revocation, main-stock-only workflows and Employer passkey attendance have focused automated tests. Employer-only support tickets are tenant-scoped by authenticated company ID.

### Accounting

- The existing accounting flow remains in place: account chart, journal entries, balanced debit/credit checks, trial balance, income statement, balance sheet, receipts/accounting-entry postings and pending approval flows.
- Posted journal corrections now use compensating reversals with an explanation; original entries remain recorded and duplicate reversals are blocked by a unique index.
- Employers can create and close non-overlapping fiscal periods. New journal and accounting postings dated inside a closed period are rejected. Closing is audited.
- Double-entry validation, reversal-line balance, self-approval prevention and accounting permissions are covered by automated tests.

### Leave and analytics

- Employees can request full-day, half-day, multi-day leave or a one-day late-arrival permission. Employers and same-branch managers can approve or deny with a reason; approved leave creates `on_leave` attendance records and approved late permission is applied to the next clock-in and payroll late calculation.
- Platform analytics now includes CSS-rendered donut/pie charts and bar charts for registrations, plan mix and subscription status, plus separate growth, revenue, subscription, geography and engagement pages with CSV export. Employer dashboard, Reports and End-of-Day include responsive bar and pie/donut indicators derived from their existing scoped metrics.
- The full manual acceptance checklist is in `docs/SYSTEM-TEST-GUIDE.md`.

## Verification performed

- Backend Jest: **13 suites passed, 52 tests passed**.
- Node syntax checks passed for the changed platform, accounting, attendance, support, service, model and frontend JavaScript modules.
- Additional syntax checks passed for the chart-enabled dashboard, reports, end-of-day and platform pages. `git diff --check` reports only normal line-ending conversion warnings.
- The role-focused tests exercise permitted and denied active functions, delegated task enable/disable, main-stock gating and Employer passkey attendance context.
- This pass did **not** exercise every existing workflow against a restored production-like database, a real payment provider, SMTP/email, external object storage, or a biometric terminal. Do not interpret the unit suite as an end-to-end acceptance test.

## Work still to do

### Accounting work completed in the current pass

- Customer and supplier subledger entries now support tenant-scoped balances, due dates, aging buckets, currencies and exchange rates.
- Accounting configuration now stores base/reporting currencies, tax codes/rates and fiscal-year settings; configured tax codes can calculate receipt tax.
- Bank accounts support CSV statement parsing/matching and reconciliation records with differences and status.
- Fiscal-period closing creates a balanced retained-earnings journal and records the closing summary.
- Financial statements can be downloaded as CSV. Backups now create SHA-256 manifests, apply retention, support optional scheduling and have a checksum verification command.

These features still require deployment acceptance and accountant review; configured tax defaults are not a substitute for jurisdiction-specific tax advice.

### Requires external configuration or real hardware

1. Configure platform JWT secret, supported platform admin provisioning, HTTPS WebAuthn origin/RP ID and restart the backend. Existing platform sessions must sign in again after session-format changes.
2. Configure a payment provider and validate signed webhooks, idempotency and actual XAF/XOF/USD settlement behavior before enabling automatic renewals. The platform payment review screen covers manual records; no provider webhook is connected by this pass.
3. Configure encrypted object storage independent of MongoDB/application disks, a backup schedule, retention and alert delivery. The dashboard only reports local backup files it can detect and does not assert that they are offsite or verified.
4. Restore a backup into a separate staging database and document the measured recovery procedure before production use.
5. Integrate and test the exact biometric terminal vendor SDK/API if the requirement is for an individual fingerprint/face template rather than device-local passkey verification.
6. Configure email delivery for company support replies, announcements and renewal/security notices. Current tickets are visible and replyable in the app; email delivery is not connected.

### Product and acceptance work remaining

1. Run authenticated browser acceptance tests for every platform role, CRUD button, subscription/payment state, company status action, ticket visibility, filters, pagination and exports using seeded test accounts.
2. Complete the platform pages with operational forms for richer targeting/scheduling, support assignment, integration credentials and announcements. Secrets must remain environment/secret-store values and must never be echoed into the UI.
3. Add historical health/incident snapshots and an actual backup scheduler, backup verification records and restore-test workflow. Current system health is a live snapshot.
4. Implement configurable platform settings persistence for non-secret values if settings must be edited in the UI; the current page safely displays effective environment settings and indicates that edits require server environment changes.
5. Mature accounting with bank reconciliation, tax configuration by jurisdiction, customer/supplier subledgers and aging, multi-currency revaluation, fiscal-year close/retained-earnings workflow, and auditor acceptance against a qualified accountant's sample statements. XAF/XOF/USD plan prices are distinct; that does not yet make company books multi-currency.
6. Verify branch/task combinations on real employee accounts and correct any legacy role data that does not match the intended employer assignments. Role-focused middleware tests passed, but full workflow acceptance for every legacy permission combination is still required.
7. Verify attendance in HTTPS on the intended shared phone and verify terminal integration separately. Local development and WebAuthn browser/device constraints can prevent passkey enrollment on unsupported origins or hardware.
8. Review the platform support and workspace data-retention policy, including who may create and keep records and how ticket exports are authorized.

## File cleanup

No new implementation file from this pass was removed as “useless”: the new platform workspace model, Employer support page/route, fiscal-period model, tests and existing platform session/history tools are referenced by live routes or tests. The project’s existing `PROJECT_STRUCTURE.txt`, `checkpoints/` and `script/` were not created or removed in this pass.

## Useful commands

From `backend/`:

```powershell
npm test -- --runInBand
npm run start
npm run provision:platform-admin
```

Provision/reset platform admin credentials only through the existing scripts and environment variables. Do not place platform passwords, JWT secrets, payment keys or database credentials in frontend files or documentation.
