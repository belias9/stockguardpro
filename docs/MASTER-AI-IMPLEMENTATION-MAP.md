# StockGuardPro Master AI General Manager — Implementation Map

Status: Phase 0 architecture inspection completed on 2026-11-28. Implementation is incremental; this document records the actual extension points and boundaries.

## Existing architecture

- **Frontend:** plain JavaScript, HTML and CSS. `frontend/index.html` loads shared API clients, navigation/access maps and page modules. Hash routing is handled by `frontend/js/core/router.js`.
- **Backend:** Express in `backend/server.js`, with Mongoose models and service-layer business logic. MongoDB is the system of record.
- **Authentication:** `backend/middleware/auth.js` verifies JWTs, loads the tenant user/company, enforces subscription write access, policy acknowledgement, co-employer scopes and branch context. Employer and employee functions are represented by `User.role`, `roles`, `activeRoles`, `delegatedPermissions` and `employerPermissions`.
- **Tenant boundary:** company IDs are attached from the authenticated user and must be present in every AI query. Non-employers are additionally constrained to their branch and permitted warehouses where the existing module requires it. Super Admin routes are separate under `/api/platform` and must not be used for private company intelligence.
- **Existing AI:** `/api/ai` and `backend/services/aiService.js` already provide OpenAI-backed insights, stock queries, input assistance, voice commands, predictions and report generation. The provider is optional and currently falls back to “not configured” responses.
- **Business data:** receipts, inventory, withdrawals, pre-recorded purchases, accounting entries/journals, salaries, attendance, customers, suppliers/companies, branches, warehouses and users are existing records. Existing services remain authoritative for mutations.
- **Governance:** management approvals, notifications, audit logs and role/task middleware already exist and will be reused. AI recommendations must not bypass those controls.
- **Offline:** local mode uses `SyncQueue` and `syncService`; AI records should be labelled local/pending where applicable and must not imply cloud execution.
- **Automation:** `backend/config/cron.js` is the existing scheduler. Any AI scheduled work will be added as bounded, idempotent jobs rather than a second scheduler.

## AI extension boundaries

1. Add a provider-independent, deterministic analysis layer first. It will calculate verified metrics from database records and remain useful without an external AI key.
2. Add optional language/explanation generation through the existing provider abstraction. Provider output is untrusted text and cannot execute tools or mutate records directly.
3. Store company-scoped AI configuration, memory, alerts, investigations, approvals and activity with explicit status/type fields. Do not store passwords, tokens or raw provider secrets.
4. Expose employer dashboard and command endpoints under `/api/ai/general-manager`; preserve the existing `/api/ai/*` contracts.
5. Permit read-only scoped analysis to authorised managers only when company settings allow it. Employer-only configuration and sensitive approvals remain backend-enforced.
6. All sensitive actions become approval records first. Existing inventory, payroll, accounting, receipt and user services remain the only mutation paths.

## Initial implementation sequence

- **Slice A:** company-scoped AI foundation, deterministic business snapshot, period comparisons, inventory alerts, typed insight records, activity/audit trail and safe command parsing.
- **Slice B:** alerts/acknowledgement, employer approval records, AI settings, memory review/removal, provider explanation adapter and General Manager dashboard.
- **Slice C:** scheduled reports/monitoring, receipt investigations, workforce/attendance analysis, customer/supplier analysis and offline queue status.
- **Slice D:** prediction models, exports, performance indexes, browser acceptance tests and production configuration documentation.

## Implemented in the current pass

- Slice A and the governance/monitoring portions of Slice B are live in the existing `/api/ai` route without changing legacy AI endpoint contracts.
- Deterministic overview, typed findings, forecasts, workforce/customer/supplier analysis, receipt investigations, management reports, activity history, employer configuration, company memory and approval records are implemented.
- Existing cron now supports opt-in AI monitoring with duplicate-alert suppression. It never changes inventory, payroll, accounting, receipts or employment records.
- Provider-dependent explanations can be queued in a tenant-scoped `AIAnalysisQueue`; deterministic answers return immediately and queued work is retried by the existing scheduler when a provider is configured.
- The shared AI page now exposes the General Manager dashboard, forecasts, domain signals, receipt investigations, report generation, approval queue, activity, configuration and synchronization status.
- Automated regression status after this pass: 14 suites and 54 tests passed; backend/frontend syntax checks passed.

## Current completion assessment (2026-11-29)

This project contains a working deterministic AI foundation, not a fully completed 27-phase AI General Manager. Phase 0 inspection and Phase 1 modular architecture are complete; Phases 2-13 are partially implemented and must not be described as complete until their documented capabilities are implemented and validated against representative company data. Current functions include scoped overview/comparisons, inventory and sales summaries, expense/purchase summaries, workforce/customer/supplier signals, basic forecasts, receipt anomaly candidates, recommendations, notification monitoring, and report exports. Findings are review signals and do not establish causation or employee misconduct.

Remaining internal work includes deeper stock movement and expiry analysis, supplier price/reliability history, cash-flow and margin trends, seasonality-aware forecasts, evidence-linked investigation UI and lifecycle, usable memory and approval management, automated scheduled report configuration, spreadsheet exports, branch-aware AI activity/approval records, stronger command intent coverage, and browser/mobile/offline/load/security acceptance. AI approval records currently record decisions; they do not execute business mutations. That limitation is intentional until each operation is mapped to an existing service and revalidated under its authorization rules.

Phases 17 and parts of 18 require external services for production use, but local integration adapters and safe failure behavior are internal work. Provider credentials must be configured outside source control. See `MASTER-AI-INTEGRATION-GUIDE.md` for setup boundaries. Phase 25 requires representative load testing; Phase 26 is only truthful after the other applicable work is verified.

## Explicit safety rules

- Never fabricate a figure or report an operation as completed without a persisted result.
- Label output as fact, calculation, prediction, recommendation, anomaly, pending approval or completed action.
- Never let AI text choose arbitrary models, routes, database queries, JavaScript or shell commands.
- Do not approve payments, alter stock, modify payroll, change employment status, delete transactions or transfer money autonomously.
- Re-check company, role, branch and approval permissions immediately before any future action executor is added.

## Phase 1 architecture delivery (2026-11-30)

Phase 1 now has a dedicated deterministic core at `backend/services/ai/generalManagerCore.js` and a component registry at `backend/services/ai/engineRegistry.js`. The core composes the existing business-intelligence, domain-intelligence and prediction services; it does not fork their business calculations or create a second data model. The authenticated `/api/ai/general-manager/assessment` endpoint applies the existing subscription entitlement, employer/manager access check, branch context and tenant scope before running the core. It records each request in `AIActivity`.

The assessment separates verified record counts, calculated statistics, predictions, recommendations and unverified anomalies. It returns bounded summaries instead of raw company datasets, includes the selected company/branch scope and reporting period, degrades per analysis engine when a source fails, and never mutates business records. The dashboard now uses this consolidated result for its forecast, domain and intelligence panels and exposes the registered component map with truthful implemented/partial states.

| Phase 1 component | Current integration |
| --- | --- |
| AI General Manager core | Central assessment orchestration service |
| Business intelligence and data analysis | Existing company/branch-scoped snapshot and sales/financial services |
| Inventory and financial intelligence | Existing inventory, accounting and confirmed-purchase analyses |
| Workforce and attendance intelligence | Existing attendance aggregation and workforce analysis |
| Sales, purchasing, customer and supplier intelligence | Existing receipt, purchase and customer aggregation services |
| Predictive analytics and anomaly detection | Existing bounded forecasts and evidence-backed findings |
| Recommendations | Advisory results derived from findings and forecast signals; no autonomous action |
| Alerts and notifications | Existing scheduled monitoring and notification service |
| Employer approvals | Existing AI approval model and protected approval routes; decisions do not themselves mutate ERP records |
| AI memory and business context | Existing company-keyed memory model and employer-protected routes |
| Reporting and explanation | Existing report/export routes and optional provider explanation adapter |
| Security, permissions and audit | Existing auth/branch middleware, subscription gate, tenant-scoped queries and `AIActivity` |

This completes the Phase 1 modular architecture and its first end-to-end deterministic assessment path. It does not mean every future business capability in Phases 2–26 is complete; outstanding feature depth and integrations remain tracked in the completion assessment above and the integration guide.

## Phase 2 business context foundation (2026-11-30)

Added `backend/services/ai/businessContextService.js`, which composes the authenticated company/branch structure, active warehouses and stores, active employee responsibility counts, inventory categories and stock by location, confirmed receipt performance and confirmed purchases by branch. It uses aggregate summaries and omits employee names and customer contact data. The consolidated assessment includes this context, and the employer/authorized-manager command route can answer allowlisted questions about company structure and relative branch sales using confirmed receipts. Optional provider explanations receive the scoped context with the deterministic snapshot and are instructed to treat all record content as untrusted data.

This is the structured context foundation for Phase 2. Broader causal analysis across all operational history, department models (where the ERP has no explicit department field), cross-module explanation quality, and validation against representative production data remain incomplete.

## Known external configuration

The existing optional OpenAI integration requires deployment configuration and a secret-store value for `OPENAI_API_KEY`; no credential is added to source. WhatsApp, email, payment, biometric hardware and offsite backup remain separate integrations documented in the existing project documents.

## Plan-level AI services and platform branding (2026-11-30)

The platform plan editor now supports a Master AI General Manager feature plus a selected service set. The service catalog is centralized in `backend/services/ai/planServiceCatalog.js`, stored on `SubscriptionPlan.aiServices`, shown in the plan editor and plan cards, mirrored to subscribed company metadata, and checked by the AI backend before returning service-specific data. Existing legacy plans with the Master AI feature but no `aiServices` field retain access to the full catalog for compatibility; newly created/edited plans must select at least one service. Scheduled monitoring runs only when `automation_alerts` is licensed. The consolidated assessment and management exports omit data domains that are not in the plan.

Employer access distinguishes the subscribed General Manager in the sidebar. An entitled employer can still open AI controls when the General Manager is disabled and re-enable it. An active plan with no selected AI services gets an explicit configuration message; a non-active subscription shows its status and the Subscription page entry point. Backend analysis remains blocked until the company has an active eligible subscription.

Platform branding now has a public read-only endpoint containing only the platform name and public support contact values. The company SPA, platform console, application and attendance pages replace the default product name in existing and dynamically inserted UI; route titles use the configured name. Outgoing email and WhatsApp text messages also use the configured name. Branding remains optional and falls back to `StockGuardPro` when platform settings cannot be loaded. This change makes the name setting propagate through application UI and common outbound messages; it does not rename infrastructure identifiers, database names, environment variable keys, or historic exported files.


Inventory replenishment forecasting now subtracts pending/confirming purchase quantities for the matching item, branch and warehouse from its suggested new order amount. These records are not treated as received inventory and no delivery date is assumed. The estimate remains a recent-average forecast and still omits supplier lead times, transfer pipeline and seasonality.

## Phases 2-13 intelligence improvements (2026-11-30)

This pass extends the existing deterministic analysis paths without changing ERP transaction records:

- Workforce attendance gaps are counted against company working days and employee account creation dates, not all calendar days. The report calls out that holidays and individual schedule exceptions are not configured, so gaps remain review signals.
- Workforce output now includes read-only month-to-date absence and late deduction recommendations using the employer's current fixed/percentage policy and grace period. Recommendations show source counts and are explicitly not payroll calculations or changes; bonuses, advances, debts, missing attendance and contract rules are excluded.
- Customer analysis now reports repeat purchases and average order value within its explicitly limited top-spender cohort.
- Supplier analysis compares first and latest confirmed unit costs for the same supplier/item code and reports pending purchase records separately. Delivery reliability is not inferred.
- Sales analysis now includes daily and branch breakdowns plus receipt/payment-status groups and recorded refund amounts. Only finalized, payment-confirmed receipts count as revenue. Cashier summaries also show authorised confirmed-faulty investigation counts, explicitly labelled as operational history rather than evidence of intent.
- Financial analysis calculates gross profit less approved operating expenses as an operating result, and explicitly states why the result is not net profit. Where active cash/bank ledger accounts and posted journal lines exist, it reports cash-account movement separately from profit and financing flows; it is not a complete cash-flow statement or reconciled ending balance. Confirmed purchases remain separately visible and are not double-subtracted from gross profit.
- Inventory analysis includes recorded append-only movement totals. Expiry monitoring and lead-time-aware replenishment remain unsupported by existing fields; prediction still uses a recent-average assumption and excludes seasonality.
- Predictive analysis now includes revenue, approved operating-expense and confirmed-purchase run-rate projections. It exposes approximate ranges based on daily historical variation, with low/medium coverage labels and explicit stationary/independent-day assumptions; these are not profit, cash-flow or ending-balance forecasts.
- Receipt investigations check item-line arithmetic and use a 95th-percentile amount signal when at least 20 receipts are available. Both produce unconfirmed candidates only; no receipt changes, and authorized inspection is still required to confirm a fault.
- Scheduled monitoring now creates stable, scoped insights; notifies authorized recipients; resolves high-priority and branch-stock findings after they disappear; and leaves acknowledged findings closed to repeat notification while the condition persists. Unacknowledged high/critical branch alerts escalate to the employer once after the configured 1–720 hour delay. Alert creation remains plan-entitlement gated.
- The employer AI page surfaces attendance/payroll advisories, supplier price comparisons, branch and daily sales, cashier totals and confirmed inspection outcomes, product rankings, expense/purchase detail, stock review items, and movement totals. Investigation notes and resolutions are visible on the investigation list; a dedicated audit timeline and recurrence analysis remain.

| Phase | State after this pass | Remaining internal work |
| --- | --- | --- |
| 2 Business understanding | Partial | Broader history joins and cross-module explanations are not yet implemented; correlation/causation remains deliberately unclaimed. |
| 3 Business intelligence | Partial | Calendar comparisons exist, but complete equivalent daily/weekly/monthly/yearly KPI coverage, growth and customer/supplier/cashier comparisons still need finishing. |
| 4 Inventory intelligence | Partial | Movement summaries and reorder forecasts exist; expiry, safety-stock rules, supplier lead times and transfer pipeline are unavailable or not modelled in the AI yet. |
| 5 Sales intelligence | Partial | Daily, branch, product, cashier, refund and transaction status breakdowns exist; targets, approval-aware discount analysis, cancellation/return patterns and richer trend explanations remain. |
| 6 Financial intelligence | Partial | Confirmed sales, cost, approved expenses and purchases are summarized; cash-account journal movement is available when ledger data exists, but full accounting reconciliation, liabilities, complete cash-flow statements, margins and net profit remain incomplete. |
| 7 Workforce intelligence | Partial | Attendance trends and workday-based record gaps exist; schedule/leave/holiday reconciliation, task completion, workload and staffing analysis remain. |
| 8 Attendance/payroll recommendations | Partial | Current-month absence/late estimates follow the configured policy and remain advisory; contract rules, leave validation, advances, debt, bonuses and full payroll policy review remain. |
| 9 Transaction intelligence | Partial | Duplicate transaction IDs, arithmetic mismatches and high-amount review candidates are recorded unconfirmed; cashier summaries include authorised confirmed outcomes. Missing-record reconciliation, recurrence analysis and a dedicated investigation audit timeline remain. |
| 10 Purchasing/suppliers | Partial | Supplier spend, pending records and comparable confirmed item price changes exist; reliability and delivery delay analysis need delivery data. |
| 11 Customer intelligence | Partial | Active/inactive counts and repeat-purchase metrics for a top-spender cohort exist; retention cohorts, lapsed-customer analysis and broader trends remain. |
| 12 Predictive analytics | Partial | Recent-average sales and item demand/reorder estimates plus approved-expense and confirmed-purchase run rates exist with approximate uncertainty ranges; robust time-series evaluation, seasonality, cash-flow/workforce forecasts remain. |
| 13 Alerts/notifications | Core workflows implemented | Priority-based company/branch routing, acknowledgement, automatic resolution when the monitored finding clears, duplicate suppression and configurable employer escalation for unacknowledged high/critical branch alerts are implemented. Alert analytics, per-category routing rules and production notification-delivery/load validation remain. |

Current boundaries for Phases 2-13 remain: broad causal analysis, complete accounting/cash-flow coverage, target and discount-policy context, schedule/leave-aware missing-attendance reconciliation, expiry and supplier lead-time data, evaluated seasonality and workforce/cash forecasts, full investigation evidence/lifecycle UX, configurable report schedules, alert analytics and category routing, and live production/mobile/offline/security/load validation. Therefore Phases 2-13 are **in progress, not fully complete**.

Verification on 2026-11-30: all backend Jest tests passed (22 suites, 93 tests); focused predictive analytics and General Manager route/alert tests passed; Node syntax checks passed for changed AI service/page files; `git diff --check` passed with repository line-ending conversion notices. This verifies automated service behavior only, not live browser rendering or production data behavior.

## Follow-up internal implementation pass (2026-12-05)

This update supersedes the older remaining-work descriptions above for the following areas:

- **Phases 2–3:** Customer lifetime spend, repeat-customer totals and window-limited monthly retention cohorts are now derived from linked receipt history. Posted-ledger financial totals are surfaced separately from the sales-based estimate.
- **Phase 4:** Stock forecasting now includes configured lead-time risk, item expiry review dates, pending supply and branch balancing suggestions. Expiry is item-level; expiry by batch and automated transfer execution remain absent.
- **Phase 5 and 9:** Sales reporting includes target comparison, duplicate payment transaction IDs and receipt-to-posted-journal reconciliation with missing-posting samples. The system does not repair accounting automatically.
- **Phase 6:** Customer/supplier balances use correctly signed subledger aggregates; financial analysis separates financing payables and loans receivable. Full cash-flow statements, source transaction completeness and qualified-accountant validation remain outstanding.
- **Phases 7–8:** Existing schedule, task, attendance, leave, bonus, debt, advance, tax, pension, insurance and holiday settings feed advisory logic where configured. Jurisdiction-specific law and individual contract rules still need company/accountant configuration.
- **Phase 12:** Forecast trend fitting includes zero-activity calendar days, holdout metrics, coverage limits, descriptive weekday factors, expiry/lead-time signals and explicit caveats. This is not a validated production seasonal model and does not include robust cash-flow or staffing forecasting.
- **Phase 15:** The dashboard now exposes the report templates, delivery history, receipt posting exceptions and ledger statement details. Live browser/mobile acceptance remains an external/manual validation task.
- **Phase 18:** Conflict review shows local payloads and audit choices with company/branch scoping. Resolution currently records the human decision and retains evidence; it does not merge or replay data. Multi-device tests remain necessary.
- **Phases 21–22:** Schedule controls support frequency, UTC time, delivery channels and validated email recipients; report history is visible. External email/WhatsApp delivery awaits providers, and additional templates can still be designed.
- **Phase 25:** Health history captures database ping latency and queue age, returns bounded trend summaries, and is protected by platform authentication plus `health.read`; the load smoke command reports status distributions, throughput and latency percentiles. Running it against production-like data and adding deployment monitoring remain operator work.

Latest implementation verification is recorded in `MASTER-AI-FINAL-IMPLEMENTATION-REPORT.md`. No browser/device, real multi-device, external provider or production load result should be inferred from backend Jest tests.

Latest internal additions: equivalent-period margin and discount rate comparisons; a cross-module revenue versus gross profit review signal; expiry- and lead-time-aware branch transfer recommendations; weekday forecast holdout evaluation; schedules that run all enabled frequencies with ISO-week deduplication; eight report templates with formula-safe, sectioned CSV exports; structured scheduled report content in delivery history; and bounded, authenticated 90-day health metrics with retention and workload indexes. Full backend verification passed: 36 suites and 136 tests.
