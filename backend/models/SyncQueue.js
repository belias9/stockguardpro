/**
 * SyncQueue Model
 * Every write that happens on a local server gets queued here.
 * When internet returns, queue flushes to cloud.
 */
const mongoose = require('mongoose');

const syncQueueSchema = new mongoose.Schema({
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    branch: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', required: true, index: true },

    // What to sync
    action: {
        type: String,
        enum: ['CREATE', 'UPDATE', 'DELETE'],
        required: true
    },
    entityType: {
        type: String,
        required: true
        // Inventory, Receipt, Withdrawal, Attendance, Salary, etc.
    },
    entityId: { type: mongoose.Schema.Types.ObjectId, required: true },
    payload: { type: mongoose.Schema.Types.Mixed, required: true },

    // Sync state
    status: {
        type: String,
        enum: ['pending', 'syncing', 'synced', 'failed', 'conflict', 'resolved'],
        default: 'pending',
        index: true
    },
    attempts: { type: Number, default: 0 },
    lockedAt: { type: Date, default: null },
    nextAttemptAt: { type: Date, default: Date.now, index: true },
    lastAttemptAt: Date,
    syncedAt: Date,
    error: String,
    conflictReason: { type: String, default: '', maxlength: 1000 },
    conflictServerSnapshot: { type: mongoose.Schema.Types.Mixed, default: null },
    conflictServerSnapshotAvailable: { type: Boolean, default: false },
    resolvedAt: { type: Date, default: null },
    resolvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },

    // Idempotency
    localId: { type: String, unique: true, required: true },
    operationId: { type: String, default: null, index: true },
    direction: { type: String, enum: ['outbound', 'inbound'], default: 'outbound', index: true },
    sourceNodeId: { type: String, default: null, index: true },
    serverId: { type: mongoose.Schema.Types.ObjectId, default: null },

    createdAt: { type: Date, default: Date.now }
});

syncQueueSchema.index({ company: 1, status: 1, createdAt: 1 });
syncQueueSchema.index({ status: 1, attempts: 1 });
syncQueueSchema.index({ status: 1, nextAttemptAt: 1, createdAt: 1 });

module.exports = mongoose.model('SyncQueue', syncQueueSchema);
