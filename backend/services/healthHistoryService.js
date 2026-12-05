const mongoose = require('mongoose');
const HealthSnapshot = require('../models/HealthSnapshot');
const AIAnalysisQueue = require('../models/AIAnalysisQueue');

async function recordSnapshot() {
    const rows = await AIAnalysisQueue.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]).catch(() => []);
    const aiQueue = { pending: 0, processing: 0, failed: 0 };
    for (const row of rows) if (Object.prototype.hasOwnProperty.call(aiQueue, row._id)) aiQueue[row._id] = row.count;
    const memory = process.memoryUsage();
    return HealthSnapshot.create({
        status: mongoose.connection.readyState === 1 ? 'OK' : 'DEGRADED',
        databaseState: String(mongoose.connection.readyState),
        uptimeSeconds: Math.floor(process.uptime()),
        aiQueue,
        processMemory: { rss: memory.rss, heapUsed: memory.heapUsed, heapTotal: memory.heapTotal }
    });
}

async function history(limit = 48) {
    return HealthSnapshot.find({}).sort({ createdAt: -1 }).limit(Math.min(Number(limit) || 48, 288)).lean();
}

module.exports = { recordSnapshot, history };
