const mongoose = require('mongoose');

const healthSnapshotSchema = new mongoose.Schema({
    status: { type: String, enum: ['OK', 'DEGRADED'], required: true },
    databaseState: { type: String, required: true },
    databaseLatencyMs: { type: Number, min: 0, default: null },
    telemetryErrors: [{ type: String, maxlength: 160 }],
    oldestPendingAnalysisAgeSeconds: { type: Number, min: 0, default: null },
    uptimeSeconds: { type: Number, min: 0, required: true },
    aiQueue: { pending: { type: Number, default: 0 }, processing: { type: Number, default: 0 }, failed: { type: Number, default: 0 } },
    processMemory: { rss: Number, heapUsed: Number, heapTotal: Number },
    createdAt: { type: Date, default: Date.now }
}, { versionKey: false });

// Five-minute snapshots retain enough history for the 90-day health API while
// keeping the operational telemetry collection bounded.
healthSnapshotSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 });
module.exports = mongoose.model('HealthSnapshot', healthSnapshotSchema);
