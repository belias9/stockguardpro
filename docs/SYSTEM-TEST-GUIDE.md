# StockGuardPro complete system test guide

Updated: 2026-11-14

This is the repeatable acceptance checklist for a fresh local or LAN deployment. Record the account, date, browser, URL, result, and evidence for every test. Do not use production data for destructive tests.

## 1. Start-up and environment

1. Install the versions listed in `backend/package.json` and run `npm install` inside `backend`.
2. Configure `backend/.env` with MongoDB, `JWT_SECRET`, `CLIENT_URL`/`CLIENT_URLS`, and the required WebAuthn values. For LAN testing, use the real frontend origin, for example `http://192.168.1.20:5000`, or HTTPS. Production passkeys require HTTPS.
3. Start MongoDB, then run `npm.cmd start` in `backend`.
4. From the same computer verify `/api/health`, `/`, `/platform.html`, and `/attendance-kiosk.html` return HTTP 200.
5. From another device on the LAN open the server address, not `localhost`. Verify login, API calls, images, Socket.IO notifications, and logout. Browser developer tools must show API requests going to the server address rather than `localhost` or port 5000 unexpectedly.
6. Confirm an unauthenticated request to `/api/platform/overview`, `/api/leave`, and `/api/accounting/ledger/journals` returns 401.
7. Run `npm.cmd test -- --runInBand` in `backend`. The baseline currently contains 12 suites and 49 tests.

## 2. Accounts and role isolation

Create one Employer, one employee with no active role, employees assigned to manager/accountant/cashier/storekeeper roles, and a second branch. Sign in separately in private browser windows.

1. Employer: verify company settings, users, branches, inventory, accounting, payroll, attendance, reports, subscriptions, support, audit, and permissions are visible.
2. Employee without an assigned role: verify only employee functions are visible; call a manager, accounting, stock, and approval endpoint directly and confirm 403.
3. Manager: verify only assigned manager tasks and permitted branch data are visible. Try another branch and confirm 403 or an empty scoped result.
4. Accountant: create/view permitted accounting entries and reports; confirm stock, payroll, and administration actions are denied unless explicitly delegated.
5. Cashier/storekeeper: test only their assigned sales/stock workflows and confirm direct API denial for unrelated actions.
6. In Employer > Permissions, assign a task, verify it works, revoke it, and verify both the menu and direct API call are denied. Deactivate an active role and repeat.
7. Verify every company user cannot read another company’s IDs, reports, attendance, payments, or support tickets by changing the URL/body ID manually.

## 3. Attendance, device, and passkeys

1. Employer registers a shared phone/device and assigns the allowed branch.
2. While signed in as Employer on that same phone and origin, choose the phone and select **Register employer attendance**. Approve the browser’s fingerprint/face/screen-lock prompt. Confirm the response contains `publicKey.user.name` and registration succeeds.
3. Enroll an employee using the employee ID. Confirm the employee completes the phone prompt and the enrollment appears in the Employer enrollment list.
4. Open `attendance-kiosk.html` on the shared phone. Enter the employee ID, select branch, choose clock in, and approve the passkey. Confirm one attendance record is created. Repeat clock-in and confirm it is rejected as a duplicate.
5. Enter the Employer email and verify the Employer can clock in/out only after the Employer passkey was enrolled on that phone.
6. Clock out and verify the same record contains clock-in/out times, device reference, method, branch, and audit event.
7. Revoke an employee credential and confirm that credential can no longer clock in.
8. Test an employee’s personal passkey from the Attendance page. Confirm the passkey is stored, can clock in/out, and never stores a fingerprint or face template.
9. Test a late-permission request approved until a future time. Clock in before the approved time and verify the late deduction is suppressed. Test after the approved time and verify normal late handling.
10. Test unsupported HTTP/LAN passkey use. The UI must explain that HTTPS or localhost is required; do not treat a browser security restriction as a server failure.

## 4. Leave and late-permission workflow

1. Employee opens **Leave & late-arrival requests**, submits a one-day annual leave request, and verifies status `pending`.
2. Submit a multi-day request and a half-day request. Verify weekends/non-working days are excluded according to company working-day settings.
3. Submit a late-permission request with an expected arrival time later than the configured work start. Verify a past date, invalid time, overlapping request, and missing reason are rejected.
4. Employer or branch Manager sees pending requests. Approve a leave request and verify attendance records for configured working days become `on_leave`.
5. Deny a request without a reason and verify rejection. Deny with a reason and verify the employee sees it.
6. Confirm a reviewer cannot approve their own request, a manager cannot review another branch, and an employee can cancel only their own pending request.
7. Verify approved leave cannot overwrite an existing clock-in and the reviewer receives a conflict error.

## 5. Inventory, sales, and operations

1. Create categories, products, units, suppliers, branches, warehouses, and store locations.
2. Receive stock, verify quantities and valuation, transfer between permitted locations, and verify approval requirements.
3. Create a sale/receipt, verify stock decreases, totals, payment method, receipt numbering, and accounting source entry.
4. Test selling-price authorization with an employee lacking permission and then with an authorized employee.
5. Test low-stock alerts, damaged/faulty goods, withdrawals, returns, and end-of-day cashier totals.
6. Verify branch/store isolation and that offices are not treated as inventory locations.

## 6. Authentic accounting workflow

1. Ensure default ledger accounts exist. Create a balanced manual journal with equal debit and credit totals; verify an unbalanced journal is rejected.
2. Post sales, receipts, expenses, purchases, payroll, and loans. Confirm each source produces exactly one balanced journal and cannot be posted twice.
3. Create and close a fiscal period. Confirm new postings dated inside a closed period are rejected.
4. Reverse a posted journal with a reason. Verify the original remains unchanged and a compensating reversal swaps every debit and credit.
5. Review trial balance, account balances, reports, exports, and audit history. Confirm accounting users cannot read other companies’ books.
6. Reconcile a test bank/cash balance manually and document differences. Tax rules, bank-provider reconciliation, and jurisdiction-specific filings remain deployment-specific controls.

## 7. Payroll, reports, dashboard, and end of day

1. Configure salaries, allowances, deductions, attendance rules, and pay period.
2. Generate payroll with present, absent, late, approved leave, and approved late-permission employees. Verify the calculation and audit trail.
3. Employer dashboard: verify inventory, withdrawals, attendance, salary, message cards and the operational bar charts update after data changes.
4. Reports: verify company value, structure value, sales, profit, margin, date filters, and performance charts. Export results and inspect CSV values.
5. End of Day: verify cashier, inventory, attendance, withdrawals, payroll, messages, chart indicators, saved reports, branch manager visibility, and downloads.

## 8. Subscription plans and platform administration

1. Provision a platform admin and sign in at `/platform.html`. Verify the session is an HttpOnly cookie; page JavaScript must not receive a bearer token.
2. Test each platform role. Support must not read payments; billing must not manage support unless assigned; auditors must be read-only; unauthorized API calls must return 403.
3. Create a plan with prices in XAF/XOF/USD, monthly/annual values, features, and numeric limits. Edit it, reload it, deactivate it, and reactivate it. Invalid prices, limits, names, and feature arrays must be rejected.
4. In Subscriptions, change a company from Plan A to Plan B with a reason. Confirm the subscription references Plan B, its features/limits come from Plan B, and the subscription history/audit log contains the change. Repeat as a downgrade and verify the reduced plan is reflected; no data is deleted.
5. Review platform overview, company filters, analytics date ranges, registrations, plan distribution, status charts, collections, countries, support, announcements, incidents, feedback, data requests, health, backups, security sessions, integrations, releases, API metadata, settings, and audit export.
6. Verify platform pages expose metadata only and never company transaction details or private accounting records.

## 9. Support, notifications, and security regression

1. Company user creates a support ticket and adds a reply. Platform support responds publicly and internally; confirm internal notes are hidden from the company.
2. Test password reset/change, logout, session expiry, revoked sessions, rate limits, sanitization, CORS, Helmet, and invalid object IDs.
3. Verify audit events exist for role changes, attendance, leave decisions, journal reversals, plan changes, subscription decisions, and platform administration.
4. Run the automated suite and syntax checks after every deployment. Record any unavailable external provider, email, payment, backup, biometric terminal, or browser-specific test as a limitation rather than marking it passed.

## 10. Evidence and release decision

The release is acceptable only when all critical workflows above pass on a LAN device and with the intended roles. Attach screenshots or API responses for denied requests, passkey registration, leave approval, journal reversal, plan change, and exports. Do not call the system production-ready until payment webhooks, email delivery, offsite backup restore, hardware biometric integration, and authenticated browser coverage have also been tested.
