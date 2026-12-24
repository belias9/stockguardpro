const mongoose = require('mongoose');

const syncChangeSchema = new mongoose.Schema({
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    branch: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', default: null, index: true },
    action: { type: String, enum: ['CREATE', 'UPDATE', 'DELETE'], required: true },
    entityType: { type: String, required: true },
    entityId: { type: mongoose.Schema.Types.ObjectId, required: true },
    payload: { type: mongoose.Schema.Types.Mixed, required: true },
    operationId: { type: String, required: true, unique: true, index: true },
    sourceNodeId: { type: String, required: true, index: true },
    sequence: { type: Number, required: true, index: true },
    createdAt: { type: Date, default: Date.now, index: true }
}, { versionKey: false });

syncChangeSchema.index({ company: 1, sequence: 1 });
syncChangeSchema.index({ company: 1, branch: 1, sequence: 1 });

module.exports = mongoose.model('SyncChange', syncChangeSchema);
