# StockGuardPro integration and deployment handoff

This guide is for the core ERP release. AI and WhatsApp are intentionally disabled until the hosted ERP passes acceptance testing. Never commit secrets, database URLs, JWT keys, SMTP passwords, SMS credentials or CAPTCHA secrets.

## 1. Hosting layout

| Component | Where to host | Notes |
|---|---|---|
| Frontend | Vercel, project root `frontend/` | Static browser application and preview deployments. |
| Backend | Render, Railway, Fly.io or another persistent Node host, project root `backend/` | Required for Express, Socket.IO, scheduled jobs and MongoDB access. Guide: https://render.com/docs/deploy-node-express-app |
| Database | MongoDB Atlas | Use separate development, preview and production databases. Atlas: https://www.mongodb.com/atlas/database |
| Email | SMTP provider or Resend | Required for verification links and password reset. Resend: https://resend.com/features/email-api |
| SMS | Twilio Verify/Messaging or a local provider | Not implemented yet. API: https://www.twilio.com/docs/messaging/api |
| CAPTCHA | Google reCAPTCHA v2 Checkbox | Configure a public site key and backend secret. Guide: https://developers.google.com/recaptcha/docs/display |

Vercel should host the frontend only. Do not put MongoDB credentials or backend JWT secrets in the frontend project.

## 2. Where environment variables go

Local backend file: `stockguardpro/backend/.env`.

Create it from the template:

```powershell
Copy-Item backend/.env.example backend/.env
```

For the deployed backend, add the same values in the backend host's Environment/Secrets settings. For Vercel, add only the browser-safe API URL in Project Settings -> Environment Variables. Documentation: https://vercel.com/docs/environment-variables

Example frontend variable:

```text
STOCKGUARD_API_URL=https://api.example.com/api
```

Minimum backend configuration, with real values supplied separately per environment:

```text
NODE_ENV=production
PORT=5000
APP_MODE=cloud
MONGODB_URI=mongodb+srv://<user>:<password>@<cluster>/<database>?retryWrites=true&w=majority
JWT_SECRET=<long-random-secret>
JWT_REFRESH_SECRET=<different-long-random-secret>
CLIENT_URL=https://app.example.com
CORS_ORIGINS=https://app.example.com
ENABLE_AI_FEATURES=false
ENABLE_WHATSAPP_FEATURES=false
REQUIRE_EMAIL_VERIFICATION=true
```

Use names in `backend/.env.example` as the source of truth. Never expose `MONGODB_URI`, JWT secrets, SMTP passwords, SMS secrets, CAPTCHA secrets, local activation tokens or platform keys to the frontend. MongoDB reference: https://www.mongodb.com/resources/products/fundamentals/mongodb-connection-string

## 3. Deployment order

1. Create a non-production Atlas database and database user.
2. Deploy the backend with preview credentials and preview CORS/client URL.
3. Confirm the backend health endpoint and database connection in host logs.
4. Deploy `frontend/` to a Vercel preview and set `STOCKGUARD_API_URL` to the preview backend URL.
5. Register a test company and verify its email link. Registration is blocked from entering the application until verified.
6. Test two companies, branches, sales, inventory, accounting, offline synchronization and backups.
7. Restore a backup into a separate test database.
8. Promote only the tested commit with separate production environment variables.

Never point development or preview at the production database.

## 4. Email verification

Existing routes are `POST /api/auth/send-verification` and `GET /api/auth/verify-email/:token`. The adapter is `backend/utils/emailService.js`. Configure its SMTP/provider variables in `backend/.env`, then test registration, resend verification and password reset in preview. The current flow uses a verification link, not a numeric email code.

## 5. SMS confirmation — external integration still required

SMS is not active. Later: create a Twilio account at https://www.twilio.com/, store its credentials only in the backend host, add an adapter beside `backend/utils/emailService.js`, store a hashed expiring challenge, rate-limit attempts, and block registration until success. Never call the provider from browser code. Test in preview first.

## 6. CAPTCHA / anti-bot — external integration still required

CAPTCHA uses Google reCAPTCHA v2 Checkbox. Create a site key and secret at https://www.google.com/recaptcha/admin/create, add the Vercel hostname to the allowed domains, put the public site key in frontend configuration and secret in backend configuration, verify the token server-side, reject expired/reused/invalid tokens and rate-limit failures. Official guide: https://developers.google.com/recaptcha/docs/verify.

## 7. Local-server activation

1. Employer requests activation through `POST /api/company/local-server-activation/request`.
2. Super Admin checks subscription eligibility and approves it.
3. Install the company-specific token only on its registered server.
4. Configure `APP_MODE=local`, `LOCAL_ACTIVATION_REQUIRED=true`, `LOCAL_COMPANY_ID`, `LOCAL_SERVER_ID` and the approved token.
5. Configure `LOCAL_ALLOWED_BRANCH_IDS` where required.
6. Desktops use Ethernet; mobiles use Wi-Fi on the same authorized LAN.

One authorized server can serve multiple branches of the same company when the network permits it. Branch identity, permissions and originating branch must remain on every transaction. Never reuse a company's token for another company.

## 8. Backups and recovery

Use Atlas backups for cloud databases and a protected backup process for local MongoDB. Store backups outside the application host, restrict access, encrypt them and test restoration into a non-production database. A backup is not verified until a restored database has been opened and checked.

## 9. Pre-production acceptance

- Authentication, email verification, password reset and role permissions.
- Company isolation with two test companies; branch isolation; two-branch manager access.
- Inventory mode hides inventory information for restricted roles while sales, dispatch and transfers remain usable.
- Receipt creation, payment confirmation, refund approval and source-location return confirmation.
- Daily ledger close and day/week/month/year analysis.
- Offline queue persistence, retry, duplicate protection and conflict resolution.
- Socket notifications independent of AI and WhatsApp.
- Local activation/device monitoring if local mode is sold.
- Backup restoration on a separate database.
- No secrets in frontend bundles/logs and no unwanted AI/WhatsApp calls.

## 10. Re-enabling deferred modules

AI and WhatsApp source code and configuration are preserved. Re-enable them only after core acceptance by changing feature flags in the backend environment, configuring provider credentials, reviewing routes/jobs and running preview test suites. Never expose provider keys in frontend code.
