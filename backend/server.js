/**
 * StockGuardPro — Server (S28 build)
 * Wires all middleware, routes, and Socket.IO.
 */
require('dotenv').config();

const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const { createServer } = require('http');
const path = require('path');

const ENV = require('./config/environment');
const { features: runtimeFeatures } = require('./config/featureAvailability');
const { connectDB } = require('./config/db');
const { validateLocalServer } = require('./services/localServerActivationService');
const logger = require('./utils/logger');

// Middleware
const { sanitize } = require('./middleware/sanitizers');
const { branchContext } = require('./middleware/branchContext');
const requestLogger = require('./middleware/requestLogger');
const { errorHandler, notFoundHandler } = require('./middleware/errorhandler');
const { globalLimiter } = require('./middleware/ratelimiter');

// Socket.IO
const { initSocket } = require('./config/socket');

// Routes
const healthRoute = require('./routes/health');

const app = express();
const httpServer = createServer(app);
// ============================================================
// 1. Security headers (helmet)
// ============================================================
app.use(helmet({
    contentSecurityPolicy: process.env.NODE_ENV === 'production' ? {
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'"],
            scriptSrcAttr: process.env.APP_MODE === 'local' ? ["'unsafe-inline'"] : ["'none'"],
            styleSrc: ["'self'", "'unsafe-inline'", 'https://cdnjs.cloudflare.com'],
            imgSrc: ["'self'", 'data:', 'https:'],
            connectSrc: ["'self'", 'ws:', 'wss:'],
            fontSrc: ["'self'", 'https:', 'data:'],
            objectSrc: ["'none'"],
            frameAncestors: ["'none'"],
            // The LAN server is intentionally HTTP-only. Do not upgrade its
            // relative frontend assets to HTTPS, which would cause browsers
            // to report ERR_SSL_PROTOCOL_ERROR on port 8080.
            upgradeInsecureRequests: process.env.APP_MODE === 'local' ? null : []
        }
    } : false,
    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: process.env.APP_MODE === 'local' ? false : undefined
}));

app.disable('x-powered-by');

// Only company logos are public assets. Private policy files use an
// authenticated company-scoped download route instead of static hosting.
app.use('/uploads/logos', express.static(path.join(__dirname, 'uploads', 'logos'), {
    dotfiles: 'deny',
    index: false,
    fallthrough: false,
    // The LAN frontend runs on a different origin (port 3000) from the API
    // (port 5000). Logos are intentionally public branding assets, so allow
    // browsers to display only these static files cross-origin.
    setHeaders: res => res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
}));

// ============================================================
// 2. CORS
// ============================================================
const configuredClientOrigins = [...new Set([process.env.CLIENT_URL, ...(process.env.CLIENT_URLS || '').split(',')].map(value => String(value || '').trim().replace(/\/$/, '')).filter(Boolean))];
function isLocalLanOrigin(value) {
    try {
        const url = new URL(String(value));
        if (url.protocol !== 'http:') return false;
        const host = url.hostname;
        return host === 'localhost' || host === '127.0.0.1' || /^10\.(?:\d{1,3}\.){2}\d{1,3}$/.test(host) || /^192\.168\.(?:\d{1,3}\.)\d{1,3}$/.test(host) || /^172\.(?:1[6-9]|2\d|3[0-1])\.(?:\d{1,3}\.)\d{1,3}$/.test(host);
    } catch (_) { return false; }
}
app.use(cors({
    // During local development, allow the browser's current origin so staff
    // can use the app from another device on the same LAN. Production remains
    // restricted to the configured frontend origin.
    origin: (origin, callback) => {
        if (!origin || configuredClientOrigins.includes(String(origin).replace(/\/$/, '')) || (process.env.APP_MODE === 'local' && isLocalLanOrigin(origin))
             || process.env.NODE_ENV !== 'production') {
            return callback(null, true);
        }
        return callback(new Error('Origin is not allowed by CORS'));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Branch-Id', 'X-Device-Key', 'X-Device-ID'],
    maxAge: 86400
}));

// ============================================================
// 3. Body parsing (with size limit)
// ============================================================
// ============================================================
// WhatsApp Webhook — MUST be before express.json()
// Needs raw body for signature verification
// ============================================================
const webhookRaw = express.raw({ type: 'application/json', limit: '1mb' });

if (runtimeFeatures.whatsapp) {
    const whatsappService = require('./services/whatsappService');
    app.get('/api/whatsapp/webhook', (req, res) => {
        const mode = req.query['hub.mode'];
        const token = req.query['hub.verify_token'];
        const challenge = req.query['hub.challenge'];
        if (mode === 'subscribe' && token === process.env.WHATSAPP_VERIFY_TOKEN) {
            logger.info('[WhatsApp] Webhook verified');
            return res.status(200).send(challenge);
        }
        res.sendStatus(403);
    });

    app.post('/api/whatsapp/webhook', webhookRaw, (req, res) => {
        res.status(200).send('EVENT_RECEIVED');
        const signature = req.headers['x-hub-signature-256'];
        const rawBody = req.body.toString('utf8');
        if (!whatsappService.verifyWebhookSignature(rawBody, signature)) {
            logger.warn('[WhatsApp] Invalid webhook signature — dropped');
            return;
        }
        try {
            const body = JSON.parse(rawBody);
            require('./services/whatsappIngestionService').processWebhookBody(body)
                .then(result => logger.info('[WhatsApp] Verified webhook processed', result))
                .catch(err => logger.error('[WhatsApp] Ingestion failed:', err.message));
        } catch (err) {
            logger.error('[WhatsApp] Webhook parse error:', err.message);
        }
    });
}
// Base64 product photos may accompany a multi-item stock confirmation.
app.use(express.json({ limit: '16mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// ============================================================
// 4. Sanitizers (NoSQL injection + XSS)
// ============================================================
app.use(sanitize);

// ============================================================
// 5. Request logging
// ============================================================
app.use(requestLogger);

// Protect every HTTP endpoint against broad abuse. More restrictive
// route-specific limiters are applied by individual routers as needed.
app.use(globalLimiter);

// ============================================================
// Branch context (runs after auth sets req.user in routes)
// ============================================================
app.use(branchContext);

// ============================================================
// 8. Socket.IO (initialize BEFORE routes so req.io is available)
// ============================================================
const io = initSocket(httpServer);
app.set('io', io);
app.use((req, res, next) => {
    req.io = io;
    next();
});

// ============================================================
// 9. Routes
// ============================================================
app.use('/api/health', healthRoute);

// Auth
app.use('/api/auth', require('./routes/shared/auth'));
app.use('/api/platform', require('./routes/platform'));

// Employer
app.use('/api/settings', require('./routes/employer/settings'));
app.use('/api/branches', require('./routes/employer/branches'));
app.use('/api/warehouses', require('./routes/employer/warehouses'));
app.use('/api/stores', require('./routes/employer/stores'));
app.use('/api/users', require('./routes/employer/users'));
app.use('/api/management-approvals', require('./routes/employer/managementApprovals'));
app.use('/api/audit', require('./routes/employer/audit'));
app.use('/api/archive', require('./routes/employer/archive'));
app.use('/api/logo', require('./routes/employer/logo'));

// Employee
app.use('/api/inventory', require('./routes/employee/stock/inventory'));
app.use('/api/receipts', require('./routes/employee/sales/receipts'));
app.use('/api/withdrawals', require('./routes/employee/sales/withdrawals'));
app.use('/api/cashier', require('./routes/employee/cashier/payments'));
app.use('/api/pre-records', require('./routes/employee/shop_buyer/pre-records'));
app.use('/api/inventory-mode', require('./routes/employee/manager/inventory-mode'));

// Shared
// Integrations
if (runtimeFeatures.ai) app.use('/api/ai', require('./routes/shared/ai'));
app.use('/api/applications', require('./routes/shared/applications'));
app.use('/api/policies', require('./routes/shared/policies'));
app.use('/api/end-of-day', require('./routes/shared/endOfDay'));
if (runtimeFeatures.whatsapp) app.use('/api/whatsapp', require('./routes/shared/whatsapp'));
app.use('/api/communication', require('./routes/shared/communication'));
app.use('/api/attendance', require('./routes/shared/attendance'));
app.use('/api/workforce', require('./routes/shared/workforce'));
app.use('/api/leave', require('./routes/shared/leave'));
app.use('/api/salary', require('./routes/shared/salary'));
app.use('/api/accounting', require('./routes/shared/accounting'));
app.use('/api/support', require('./routes/shared/support'));
app.use('/api/customers', require('./routes/shared/customers'));
app.use('/api/dashboard', require('./routes/shared/dashboard'));
app.use('/api/sync', require('./routes/shared/sync'));
app.use('/api/updates', require('./routes/shared/updates'));
app.use('/api/company', require('./routes/shared/company'));
app.use('/api/shareholder-invitations', require('./routes/shared/shareholderInvitations'));
app.use('/api/subscription', require('./routes/shared/subscription'));
app.use('/api/devices', require('./routes/shared/devices'));
app.use('/api/notifications', require('./routes/shared/notifications'));
// Serve the existing static frontend from Express as well as the API. This
// keeps local startup to one backend process and makes the company and
// platform pages available from the same origin.
const frontendDirectory = path.resolve(__dirname, '../frontend');
app.use(express.static(frontendDirectory, {
    dotfiles: 'deny',
    index: 'index.html',
    fallthrough: true,
    maxAge: 0
}));
// ============================================================
// 10. 404 handler (must be before error handler)
// ============================================================
app.use(notFoundHandler);

// ============================================================
// 11. Error handler (must be last)
// ============================================================
app.use(errorHandler);

// ============================================================
// Start server
// ============================================================
const PORT = process.env.PORT || 5000;
const HOST = process.env.HOST || '0.0.0.0';

async function start() {
    try {
        ENV.validate();
        await connectDB();
        if (ENV.isLocal) await validateLocalServer();
        const { startCronJobs } = require('./config/cron');
        startCronJobs();
        httpServer.listen(PORT, HOST, () => {
            logger.info(`Server running on ${HOST}:${PORT}`, {
                mode: ENV.mode,
                env: process.env.NODE_ENV || 'development',
                security: {
                    helmet: true,
                    cors: true,
                    rateLimit: true,
                    sanitize: true,
                    branchContext: true
                },
                socketIO: {
                    enabled: true,
                    rooms: ['company', 'branch', 'user']
                }
            });
        });
    } catch (err) {
        console.error('\n========== STARTUP ERROR ==========');
        console.error('Message:', err.message);
        console.error('Stack:', err.stack);
        console.error('===================================\n');
        process.exit(1);
    }

}
 // Start sync worker if in local mode
if (process.env.APP_MODE === 'local') {
    const syncService = require('./services/syncService');
    syncService.startSyncWorker();
}
start();
