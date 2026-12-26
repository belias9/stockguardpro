/**
 * Health Check Endpoint
 * Reports server status, DB state, environment, and version.
 */
const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const ENV = require('../config/environment');
const { features: runtimeFeatures } = require('../config/featureAvailability');
const { protectPlatform, platformPermission } = require('../middleware/platformAuth');
const { getPaymentProviderStatus, hasConfiguredProvider } = require('../services/paymentProviderStatus');
const appVersion = require('../config/version');

const DB_STATES = {
    0: 'disconnected',
    1: 'connected',
    2: 'connecting',
    3: 'disconnecting'
};

router.get('/', async (req, res) => {
    const dbState = DB_STATES[mongoose.connection.readyState] || 'unknown';
    const healthy = mongoose.connection.readyState === 1;

    let aiQueue = { pending: 0, processing: 0, failed: 0 };
    try {
        const AIAnalysisQueue = require('../models/AIAnalysisQueue');
        const rows = await AIAnalysisQueue.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]);
        for (const row of rows) if (Object.prototype.hasOwnProperty.call(aiQueue, row._id)) aiQueue[row._id] = row.count;
    } catch (_) { aiQueue = { status: 'unavailable' }; }
    res.status(healthy ? 200 : 503).json({
        status: healthy ? 'OK' : 'DEGRADED',
        timestamp: new Date().toISOString(),
        version: appVersion,
        environment: {
            mode: ENV.mode,
            nodeEnv: process.env.NODE_ENV || 'development',
            nodeVersion: process.versions.node,
            branchId: ENV.branchId
        },
        database: {
            state: dbState,
            host: mongoose.connection.host || null,
            database: mongoose.connection.name || null
        },
        features: {
            ai: runtimeFeatures.ai && !!process.env.OPENAI_API_KEY,
            whatsapp: runtimeFeatures.whatsapp && !!process.env.WHATSAPP_ACCESS_TOKEN,
            payment: runtimeFeatures.payment && hasConfiguredProvider(),
            paymentProviders: getPaymentProviderStatus(),
            sync: process.env.SYNC_ENABLED === 'true'
        },
        queues: { aiAnalysis: aiQueue },
        uptime: Math.floor(process.uptime()) + 's'
    });
});

router.get('/history', protectPlatform, platformPermission('health.read'), async (req, res) => {
    try {
        const history = await require('../services/healthHistoryService').history({ limit: req.query.limit, days: req.query.days });
        res.json({ success: true, ...history });
    } catch (error) { res.status(503).json({ success: false, error: 'Health history unavailable' }); }
});

module.exports = router;
