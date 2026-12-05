# StockGuardPro project architecture map

Inspected: 2026-11-30. This describes the current checkout, not the intended design in older roadmap documents. Source files and runtime behavior take precedence over aspirational documentation. No production database or external provider was accessed for this inspection.

## Repository shape

- `backend/`: Node.js/Express API, Mongoose models, domain services, platform administration, scheduled work and Jest tests. The backend declares Node.js `>=22.3.0`; its runtime validator separately accepts Node.js 18+.
- `frontend/`: plain JavaScript, HTML and CSS single-page application. `frontend/index.html` loads scripts in dependency order; there is no frontend package manifest or bundler in this checkout.
- `docs/`: architecture, permissions, workflows, roadmaps, deployment, security and implementation notes. Several documents describe earlier intended behavior; verify any claim against current code.
- The current worktree contains many pre-existing modified, added and deleted files. `PROJECT_STRUCTURE.txt` is already deleted in the worktree. This inspection did not restore or discard those changes.

## Runtime and request flow

1. `backend/server.js` loads environment configuration and starts Express, Socket.IO, scheduled jobs and the SPA. It applies Helmet, CORS, JSON parsing, sanitization, request logging and a global rate limiter before mounting route groups.
2. Company APIs are mounted under `/api`; platform administration is a separate `/api/platform` router with its own `PlatformAdmin` identity, session cookie, permission middleware, audit events and models.
3. Company authentication is JWT-based. Route middleware loads the current user from MongoDB and checks active state, role/function/delegated task, employer scope, and branch. Employee scope comes from their assigned branch; employers can supply `X-Branch-Id`, validated against their company.
4. `frontend/js/app.js` initializes authentication and the shared shell, registers page modules with `frontend/js/core/router.js`, and restores the page from the hash. `ApiClient` attaches the company JWT and selected branch header. `accessMap.js` and `menuConfig.js` control frontend visibility; backend middleware is the security boundary.

## Core business data and service ownership

- `Company` is the tenant root; it owns branch, user, subscription and company policy/settings data.
- `Branch` contains many `Warehouse` and `Store` locations. `Inventory` is a location-level stock record with a required branch and either a warehouse or store. Movement history is embedded in inventory records and is changed through inventory services.
- `Receipt` records finalized sales and item source locations. `receiptService` validates and creates sales, applies inventory movements and connects customer and withdrawal flows. A receipt is not reliable revenue until finalized and payment-confirmed.
- `PreRecord` records a purchase proposal and destination warehouse. `preRecordService` handles confirmation/recovery; stock is treated as received only after confirmation.
- `Withdrawal` is the request/approval/dispatch/receive workflow for transfers and stock supply. `withdrawalService` owns status transitions and inventory movement.
- `AccountingEntry` and `JournalEntry` are separate accounting records; `ledgerService` performs journal validation and reversals. Approved accounting entries are used for operating-expense analysis.
- `Attendance`, `LeaveRequest`, `Salary`, `CashierSession`, `Customer`, `Applicant`, `AuditLog`, `Notification`, `EndOfDayReport`, archive and subscription records support their corresponding services and route groups.
- Domain services are the intended mutation owners. AI analysis must remain read-only and must not write stock, accounting, payroll, receipt, employment or payment data directly.

## Authorization and platform boundary

- Company requests pass through `protect`, role/function/task checks, and `authorizeBranch`. Delegated permissions are loaded on each authenticated request so disabling a grant can take effect without waiting for a new JWT.
- Employer accounts may have delegated company scopes; those checks are separate from employee functions.
- Platform admins authenticate through `PlatformAdmin` and tracked `PlatformSession` state. Platform permissions are independent of company roles. Platform telemetry should remain metadata-only and must not reveal tenant financial or operational records.
- Subscription plan data is stored in `SubscriptionPlan.features`, referenced from a company `Subscription`. The Master AI General Manager API currently checks for an active subscription with the exact `ai_general_manager` feature. The legacy `/api/ai` assistant routes remain separate.

## Frontend structure

- `frontend/js/core/`: auth, API client, router, sync, socket, translations, UI and config.
- `frontend/js/api/`: page-facing API wrappers grouped by shared, employer and employee.
- `frontend/js/pages/`: role/function-specific pages. The current application has employer, manager, cashier, sales, stock, shop buyer, shared, platform and public page groups.
- The platform admin experience is served separately from `frontend/platform.html`; it has a separate API client and login/session flow.
- The employer AI page is `frontend/js/pages/shared/aiPage.js`; it selects the new General Manager UI when the protected status endpoint succeeds and otherwise falls back to the existing assistant.

## Realtime, offline and scheduled work

- Socket.IO authenticates company users and places them into user, company and branch rooms. Typed helpers publish receipt, payment, salary, transfer, attendance and stock events.
- Offline mode is server-side local/LAN operation, not browser-only offline storage. `SyncQueue` stores local writes and `syncService` pushes signed HMAC requests to a configured cloud endpoint with retries and explicit conflict states. AI analysis queue rows are separate from business write synchronization.
- `backend/config/cron.js` schedules absence marking, end-of-day reports, archive work, stale purchase recovery, queued AI explanations and AI monitoring. The monthly salary job is a reminder, not automatic payroll generation.

## Current AI General Manager implementation

- `/api/ai/general-manager/*` is inside the company-authenticated AI router. The General Manager access helper checks entitlement, company AI enablement and employer or explicitly permitted manager access.
- Deterministic analyses currently live in `businessIntelligenceService`, `aiDomainIntelligenceService`, `predictiveAnalyticsService` and `receiptInvestigationService`. `aiMonitoringService` creates deduplicated high-priority notifications. `aiService` provides optional external explanations; deterministic results are returned without OpenAI.
- AI persistence includes company-scoped `AIConfig`, `AIInsight`, `AIActivity`, `AIApproval`, `AIMemory`, `AIReceiptInvestigation` and `AIAnalysisQueue` models.
- The current continuation adds `backend/services/ai/generalManagerCore.js` and `engineRegistry.js` to compose those services, plus `businessContextService.js` for summarized company/branch structure and an assessment endpoint. These are under active development and have focused tests; there has been no authenticated browser session or live business-data verification during this inspection.
- Existing command understanding is allowlisted keyword matching. AI approval decisions record approval state but do not execute the underlying ERP mutation. Current prediction logic is a recent-average baseline, not a validated seasonal forecast. Customer/supplier/workforce analysis has limited historical and performance signals.

## Findings corrected during this continuation

1. **Master AI plan propagation:** the platform editor already lists `ai_general_manager`, but the backend company feature mirror now also recognizes it, and the seeded Enterprise plan now includes it. The API entitlement remains based on the current subscription's plan feature list.
2. **Scheduled monitoring:** monitoring now checks active subscription status, expiry and the exact `ai_general_manager` feature before analysis or notification work.
3. **Business context headcount:** active employee totals now use a distinct user count; per-responsibility counts continue to come from role aggregation.
4. **Component registry status:** components now report `implemented` or `partial` states with limits, instead of all being presented as fully active. The dashboard displays both counts.

## Remaining concrete gaps found during inspection
5. **AI routes use a 10 requests/minute per-user limiter.** The global API limit is configurable and high by default, but the AI-specific limiter remains 10/minute. Any future automation or dashboard fan-out must account for this and avoid sending many parallel AI requests.
6. **Branch context middleware runs globally before route-level authentication.** At that point `req.user` normally has not been set, so the global middleware is a no-op for company API requests. Protected routers correctly need to call their own `authorizeBranch` middleware; route coverage must be checked rather than assuming the global registration secures branch data.
7. **Documentation is not a single source of truth.** The 2026-10 decision logs and segment roadmap describe design targets; later status and implementation notes record deviations and incomplete work. Examples include inventory being per Store or Warehouse, not only per Warehouse, and monthly salary cron being a reminder. Continue updating the implementation map with verified state rather than treating planned workflows as live behavior.

## Next implementation order

1. Finish route-level branch-scope auditing, especially employer-wide analytics and cross-branch AI use.
2. Continue the AI phases against the Master AI directive using existing business services, adding scoped tests for each engine and backend permission boundary. Avoid marking a phase complete based only on a dashboard module or model existing.
3. Review and complete provider/offline/security/performance integrations; produce the final phase-by-phase status only after representative behavior is verified.

