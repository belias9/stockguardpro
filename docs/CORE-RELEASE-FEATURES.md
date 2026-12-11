# Core ERP release feature controls

The current deployment is intended to run without active AI or WhatsApp integrations.

## Disabled by default

The backend reads these environment variables:

```text
ENABLE_AI_FEATURES=false
ENABLE_WHATSAPP_FEATURES=false
```

When disabled, the application does not mount the related API routers or WhatsApp webhooks, does not schedule AI jobs, and fails closed in the AI/WhatsApp services. The frontend also hides the AI navigation and WhatsApp receipt/settings controls. Existing source files, models, packages and database records are preserved.

## Re-enable AI later

1. Configure `OPENAI_API_KEY` and `OPENAI_MODEL` in the private deployment environment.
2. Set `ENABLE_AI_FEATURES=true`.
3. Restart/redeploy the backend.
4. Verify the health response reports AI as enabled and run the AI permission and tenant-isolation tests.
5. Re-enable AI plan features only after provider-cost, privacy and acceptance testing.

## Re-enable WhatsApp later

1. Configure the Meta credentials and webhook values in the private deployment environment.
2. Set `ENABLE_WHATSAPP_FEATURES=true`.
3. Restart/redeploy the backend.
4. Configure the public HTTPS webhook and verify its signature handling.
5. Test receipt, notification and group-analysis workflows using non-production data.

Never place either provider key in frontend files, Git, documentation or exported data.

## Browser installation

The core frontend includes a minimal installable web-app manifest and a
network-first service worker for the application shell. This provides a
desktop shortcut or mobile home-screen experience. It does not replace the
existing local-server/offline synchronization architecture and does not claim
that API writes can safely execute without a reachable local backend.

## Local-server activation workflow

1. An Employer submits `POST /api/company/local-server-activation/request`
   with `serverName`, `serverId` and one or more company `branchIds`.
2. A Super Admin reviews requests at
   `GET /api/platform/local-server-activations`.
3. The Super Admin approves with
   `POST /api/platform/local-server-activations/:id/approve`, supplying the
   final `serverId` and allowed branch IDs. The returned token is shown once.
4. Store the token only in the local server's private environment as
   `LOCAL_ACTIVATION_TOKEN`, together with `LOCAL_COMPANY_ID` and
   `LOCAL_SERVER_ID`.
5. The local server validates the token, company and allowed branch list before
   listening. `BRANCH_ID` is no longer the authorization boundary; one server
   may serve multiple approved branches.
6. Revoke with
   `POST /api/platform/local-server-activations/:id/revoke` when the server is
   retired or compromised.

Local mode requires `LOCAL_COMPANY_ID`, `LOCAL_SERVER_ID` and
`LOCAL_ACTIVATION_TOKEN`. Employees remain locked to their own branch, while
employer branch selection is restricted to the activation's approved branch
list.
