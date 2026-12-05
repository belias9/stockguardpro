const mongoose = require('mongoose');

const healthSnapshotSchema = new mongoose.Schema({
    status: { type: String, enum: ['OK', 'DEGRADED'], required: true },
    databaseState: { type: String, required: true },
    uptimeSeconds: { type: Number, min: 0, required: true },
    aiQueue: { pending: { type: Number, default: 0 }, processing: { type: Number, default: 0 }, failed: { type: Number, default: 0 } },
    processMemory: { rss: Number, heapUsed: Number, heapTotal: Number },
    createdAt: { type: Date, default: Date.now, index: true }
}, { versionKey: false });

healthSnapshotSchema.index({ createdAt: -1 });
module.exports = mongoose.model('HealthSnapshot', healthSnapshotSchema);
