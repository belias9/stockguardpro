# StockGuardPro hosting guide

This guide explains how to host StockGuardPro online without putting private integration credentials, passwords, tokens, private keys, or customer data into the repository.

## Architecture

StockGuardPro has two deployable parts:

- `backend/`: Node.js/Express API, Socket.IO real-time events, scheduled jobs, and database access.
- `frontend/`: static web application.
- MongoDB: production database, preferably MongoDB Atlas or another managed MongoDB service.

Stock transfer dispatch and receipt use MongoDB transactions to keep inventory and transfer state consistent. Production MongoDB must therefore support transactions (Atlas or a replica set deployment). A standalone MongoDB process is not sufficient for these workflows.

The backend and frontend may be hosted separately, or the frontend may be served by the same HTTPS domain as the API. The backend must support long-running processes and WebSocket connections.

## Before deployment

Install Node.js 22.3 or newer, Git, a production MongoDB database, an HTTPS domain, and a host that supports Node.js processes and WebSockets. Create a staging environment first with a separate database and separate secrets.

## Deploy the backend

1. Upload or clone the project onto the backend host.
2. Install dependencies:

   ```bash
   cd backend
   npm ci
   ```

3. Configure environment variables in the hosting provider’s protected secret panel. Do not commit `.env` files.
4. Start the API:

   ```bash
   npm start
   ```

5. Configure automatic restarts and WebSocket support.
6. Use `GET /api/health` as the health check.

## Required production variables

Use the names in `backend/.env.example`, but enter the values only in the host’s protected configuration:

```text
NODE_ENV=production
PORT=<host-provided-port-or-5000>
CLIENT_URL=https://<your-frontend-domain>
API_BASE_URL=https://<your-api-domain>/api
RATE_LIMIT_MAX_REQUESTS=20000
MONGODB_URI=<private-mongodb-connection-string>
JWT_SECRET=<long-random-secret>
JWT_REFRESH_SECRET=<different-long-random-secret>
PLATFORM_JWT_SECRET=<different-long-random-secret>
WEBAUTHN_RP_ID=<your-frontend-hostname>
WEBAUTHN_ORIGIN=https://<your-frontend-domain>
APP_MODE=cloud
```

Generate unique random values for every secret. Never reuse sample values from `.env.example`.

## Optional integrations and sensitive information

AI, WhatsApp, email, storage, and external biometric integrations are optional. Leave their variables empty until configured. Add credentials only as protected server-side variables.

Never place these in frontend files, HTML, JavaScript bundles, screenshots, documentation, Git history, or support tickets:

- WhatsApp access tokens or app secrets
- OpenAI API keys
- MongoDB passwords or connection strings
- JWT or synchronization secrets
- WebAuthn private keys or signing credentials
- SMTP passwords
- Cloud storage credentials
- External biometric-device credentials

The browser may know the public API URL and WebAuthn origin, but it must never receive server secrets.

## Deploy the frontend

1. Host the contents of `frontend/` on a static HTTPS host.
2. Configure `frontend/js/core/config.js` with the public API URL:

   ```text
   https://<your-api-domain>/api
   ```

3. Configure Socket.IO to use the HTTPS backend origin when frontend and backend use different domains.
4. Configure backend CORS to allow only the real frontend origin.
5. Do not add API keys or integration secrets to the frontend.

## MongoDB production setup

- Use a dedicated least-privilege database user.
- Allow connections only from the backend host or private network where possible.
- Enable automated backups and test a restore.
- Do not expose MongoDB directly to the public internet.
- Keep staging and production databases separate.

## First production setup

1. Open the HTTPS frontend and create the first employer/company account.
2. Verify company name, timezone, branches, warehouses, and permissions.
3. Create separate daily-use employee accounts; do not share the employer login.
4. If platform administration is required, run the provisioning command from the backend host using protected variables:

   ```bash
   npm run provision:platform-admin
   ```

   Rotate the one-time administrator password after first use.
5. Test login, role access, receipts, payments, purchases, approvals, attendance, notifications, reports, and backups with staging data before launch.

## HTTPS and reverse proxy requirements

Use HTTPS everywhere. HTTPS is required for secure browser biometric/passkey features and protects login and attendance traffic. If using Nginx or another reverse proxy, forward WebSocket `Upgrade` and `Connection` headers and proxy `/api` to the backend.

## Uploaded files and backups

Company logos, receipt images, and other uploads should use durable private object storage in production. Many hosts erase local files during redeployment. Back up MongoDB and uploaded files independently, outside the application server, and test restoration periodically.

## Security checklist

- [ ] No `.env`, credentials, tokens, private keys, or production data are committed.
- [ ] Production secrets are stored only in the hosting provider’s secret manager.
- [ ] HTTPS is enabled for frontend, API, and WebSocket traffic.
- [ ] CORS allows only the real frontend origin.
- [ ] MongoDB is not publicly exposed.
- [ ] Database and file backups are enabled and restorable.
- [ ] Employer and manager permissions are tested separately.
- [ ] Logs and error reports do not contain passwords or tokens.
- [ ] Optional integrations are disabled until reviewed.
- [ ] Staging is tested before production changes.

This guide intentionally contains no real domains, credentials, integration tokens, database URLs, private certificates, or customer records. Replace angle-bracket placeholders only in the hosting provider’s protected configuration interface.
