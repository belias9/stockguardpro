# Master AI General Manager: integration and remaining work

Updated 2026-11-29. This guide separates external configuration from engineering still required in StockGuardPro. Integration credentials alone do not complete the AI phases.

## External setup

### AI request capacity

The AI endpoint limiter defaults to 120 requests per authenticated user per minute. Set `AI_RATE_LIMIT_MAX_REQUESTS` and optionally `AI_RATE_LIMIT_WINDOW_MS` in deployment configuration to tune it for the tenant workload and infrastructure. These limits are per process with the current in-memory Express limiter; multi-instance deployments need a shared rate-limit store before relying on a single cross-instance quota. Increasing the number does not replace database capacity or load testing.

### OpenAI explanations

The deterministic business calculations work without an AI provider. To enable optional explanations, configure `OPENAI_API_KEY` in the deployment secret store (never commit it). Configure the company AI provider as `openai`, confirm provider availability in the General Manager status view, then test provider timeout and quota failure. The deterministic answer must remain available when the provider fails.

### WhatsApp

Production remote management needs a WhatsApp Business account, phone number ID, access token, webhook verification secret, public HTTPS webhook URL, and approved message templates as required by Meta. Store secrets in deployment configuration. Validate sender identity against an authenticated company employer, enforce tenant and role checks, require explicit confirmation for sensitive requests, and record every request and result in the audit trail. Group analysis and remote commands are separate permissions.

### Payment/mobile money

Select and contract a payment provider for the deployment country. Obtain merchant credentials and webhook signing configuration from that provider. Use signed webhook verification, idempotency keys, provider transaction references, and reconciliation before marking a payment complete. A USSD dial request can only open the phone dialer through a user gesture and supported device/browser; it cannot silently execute a payment.

### Biometric equipment

Identify each device vendor and supported integration protocol. Obtain vendor SDK/API credentials and a network-reachable signed event source. Validate device signatures, event freshness, employee mapping and branch assignment. Do not treat a generic browser as able to read arbitrary USB biometrics.

### Email/SMS and backup storage

Choose providers, create deployment credentials, configure verified sender identities and retention. Backups need encrypted object storage, access controls, restore drills and an independent retention policy. Never expose provider credentials in frontend settings or logs.

## Internal engineering still required

- Complete Phases 1-13 beyond the current deterministic baseline: expand domain calculations, evidence links, anomaly coverage, historical comparisons, predictive validation, and lifecycle screens.
- Complete Phase 14 only by mapping each allowlisted action to an existing service, checking authorization immediately before execution, and recording request, approval, execution and failure. A recorded approval alone is not execution.
- Phase 15 dashboard usability and responsive acceptance; Phase 16 memory review/retention controls.
- Phase 18 local queue, retry/idempotency and conflict resolution tests. Never report queued work as cloud-completed.
- Phase 19-20 tenant-isolation, privacy and security test coverage, including direct API calls and hostile stored business text.
- Phase 21 configurable schedules and duplicate suppression; Phase 22 spreadsheet export.
- Phase 24 browser/mobile/offline acceptance; Phase 25 representative large-company load tests; Phase 26 final evidence-based readiness report.

## Minimum integration acceptance checklist

1. Test credentials only in a staging tenant and rotate them after any exposure.
2. Verify signatures and reject replayed or malformed provider callbacks.
3. Verify company and branch isolation with two independent test tenants.
4. Verify provider outage leaves inventory, sales, payroll and accounting usable.
5. Verify failed, pending, retried and completed states are distinguishable in UI and audit records.
6. Record provider name, environment, webhook URL and test date in the deployment runbook, never the secret values.
