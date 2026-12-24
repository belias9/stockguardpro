const mongoose = require('mongoose');

const syncStateSchema = new mongoose.Schema({
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true },
    nodeId: { type: String, required: true },
    cloudCursor: { type: Number, default: 0 },
    lastPullAt: { type: Date, default: null },
    lastSuccessfulSyncAt: { type: Date, default: null },
    lastError: { type: String, default: '', maxlength: 1000 }
}, { versionKey: false });

syncStateSchema.index({ company: 1, nodeId: 1 }, { unique: true });

module.exports = mongoose.model('SyncState', syncStateSchema);
