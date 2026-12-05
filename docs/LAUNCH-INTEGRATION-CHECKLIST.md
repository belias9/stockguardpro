# StockGuardPro launch integration checklist

This is the short reminder for the integrations that still require external accounts, credentials, deployment configuration, or hardware. Never put secrets in frontend files, CSV files, Git, or chat.

## Required before production

- [ ] MongoDB Atlas or production MongoDB: create a restricted database user, allow only the backend host, enable TLS, and set `MONGODB_URI`.
- [ ] Backend hosting: deploy the `backend` service with persistent process support, WebSockets, environment secrets, and logs.
- [ ] HTTPS domain: set `CLIENT_URL`, WebAuthn origin/RP ID, CORS, cookies, and Socket.IO to the final HTTPS domain.
- [ ] JWT/platform secrets: create strong separate values for `JWT_SECRET`, `JWT_REFRESH_SECRET`, and `PLATFORM_JWT_SECRET`.
- [ ] Backups: configure encrypted off-site storage, retention, monitoring, and a tested restore into a separate staging database.

## Payments and subscriptions

- [ ] Select the payment provider that supports the company’s target currencies and countries.
- [ ] Obtain provider credentials and configure them only in backend secrets.
- [ ] Implement/verify provider checkout, signed webhook verification, idempotency, renewals, failed payments, refunds, and reconciliation.
- [ ] Configure the employer mobile-money USSD code for each supported carrier; a browser can open a phone dial action, but it cannot silently complete a mobile-money transaction.
- [ ] Test monthly and annual plans, plan changes, grace periods, expiry, manual review, and duplicate webhook delivery.

## Messaging and AI

- [ ] OpenAI: create a restricted project key, set `OPENAI_API_KEY` and `OPENAI_MODEL`, add spending limits, and test with non-sensitive data.
- [ ] Email provider: choose SMTP or transactional email, verify the sender domain, configure credentials, and test password reset, verification, support replies, announcements, and renewal notices.
- [ ] WhatsApp Cloud API: create the Meta app/business phone, configure token, phone number ID, app secret, verify token, public HTTPS webhook, templates, and customer opt-in.
- [ ] Confirm whether the selected WhatsApp product actually delivers the group events required by the business; the app cannot force unsupported group events.

## Attendance and devices

- [ ] Test phone attendance on the actual HTTPS domain and supported phones.
- [ ] For biometric terminals, select the exact vendor/model and obtain its SDK/API, device credentials, network access, and supported enrollment format.
- [ ] Test GPS radius, device sharing detection, duplicate clock-in prevention, offline behavior, and timezone settings.

## Files, mobile, and hybrid deployment

- [ ] Configure external object storage for documents/photos and define retention/access rules.
- [ ] Test receipt images, policy documents, logos, and backup restore after deployment.
- [ ] For mobile apps, configure Capacitor backend URL, Android signing/Play Console, and Apple Developer/Xcode on a Mac.
- [ ] For hybrid branch/cloud operation, configure `CLOUD_API_URL`, `SYNC_SECRET`, real branch IDs, conflict handling, and an internet-outage recovery test.

## Final acceptance

- [ ] Create test accounts for employer, manager, accounting, main stock, stock, sales, cashier, and shop buyer.
- [ ] Test every role’s permissions, branch isolation, cross-branch sale approval, warehouse notifications, imports, receipts, attendance, leave, accounting, salary, subscription, and support flows.
- [ ] Run `npm.cmd test -- --runInBand` from `backend`.
- [ ] Perform a browser test against a restored production-like database before entering real company data.

## Already implemented locally

The application code already contains the relevant integration points for OpenAI, WhatsApp webhook handling, platform subscriptions/manual payment review, phone/passkey attendance, platform administration, inventory CSV import, receipt workflows, and role-based access. The checklist above is what must still be connected and verified outside the codebase.
