const mongoose = require('mongoose');
const { performance } = require('node:perf_hooks');
const HealthSnapshot = require('../models/HealthSnapshot');
const AIAnalysisQueue = require('../models/AIAnalysisQueue');

async function recordSnapshot() {
    const telemetryErrors = [];
    let databaseLatencyMs = null;
    if (mongoose.connection.readyState === 1) {
        const started = performance.now();
        try { await mongoose.connection.db.admin().ping(); databaseLatencyMs = Math.round((performance.now() - started) * 100) / 100; }
        catch (_) { telemetryErrors.push('database_ping_failed'); }
    }
    let rows = [];
    let oldestPendingAnalysisAgeSeconds = null;
    try {
        rows = await AIAnalysisQueue.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]);
        const oldestPending = await AIAnalysisQueue.findOne({ status: 'pending' }).sort({ createdAt: 1 }).select('createdAt').lean();
        if (oldestPending?.createdAt) oldestPendingAnalysisAgeSeconds = Math.max(0, Math.floor((Date.now() - new Date(oldestPending.createdAt).getTime()) / 1000));
    } catch (_) { telemetryErrors.push('ai_queue_metrics_failed'); }
    const aiQueue = { pending: 0, processing: 0, failed: 0 };
    for (const row of rows) if (Object.prototype.hasOwnProperty.call(aiQueue, row._id)) aiQueue[row._id] = row.count;
    const memory = process.memoryUsage();
    return HealthSnapshot.create({
        status: mongoose.connection.readyState === 1 && telemetryErrors.length === 0 ? 'OK' : 'DEGRADED',
        databaseState: String(mongoose.connection.readyState),
        databaseLatencyMs,
        telemetryErrors,
        oldestPendingAnalysisAgeSeconds,
        uptimeSeconds: Math.floor(process.uptime()),
        aiQueue,
        processMemory: { rss: memory.rss, heapUsed: memory.heapUsed, heapTotal: memory.heapTotal }
    });
}

async function history({ limit = 48, days = 7 } = {}) {
    const boundedLimit = Math.max(1, Math.min(Math.floor(Number(limit) || 48), 288));
    const boundedDays = Math.max(1, Math.min(Math.floor(Number(days) || 7), 90));
    const since = new Date(Date.now() - boundedDays * 86400000);
    const rows = await HealthSnapshot.find({ createdAt: { $gte: since } })
        .select('status databaseState databaseLatencyMs telemetryErrors oldestPendingAnalysisAgeSeconds uptimeSeconds aiQueue processMemory createdAt')
        .sort({ createdAt: -1 }).limit(boundedLimit).lean();
    const latencySamples = rows.map(row => Number(row.databaseLatencyMs)).filter(Number.isFinite);
    const average = values => values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length * 100) / 100 : null;
    return {
        period: { since, days: boundedDays },
        samples: rows.length,
        summary: {
            degradedSamples: rows.filter(row => row.status === 'DEGRADED').length,
            averageDatabaseLatencyMs: average(latencySamples),
            maximumDatabaseLatencyMs: latencySamples.length ? Math.max(...latencySamples) : null,
            maximumPendingQueue: rows.length ? Math.max(...rows.map(row => Number(row.aiQueue?.pending) || 0)) : 0,
            maximumOldestPendingAnalysisAgeSeconds: rows.length ? Math.max(0, ...rows.map(row => Number(row.oldestPendingAnalysisAgeSeconds) || 0)) : 0
        },
        history: rows
    };
}

module.exports = { recordSnapshot, history };
