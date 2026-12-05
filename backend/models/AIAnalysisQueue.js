const mongoose = require('mongoose');

const aiAnalysisQueueSchema = new mongoose.Schema({
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    question: { type: String, required: true, maxlength: 500 },
    snapshot: { type: mongoose.Schema.Types.Mixed, required: true },
    status: { type: String, enum: ['pending', 'processing', 'completed', 'failed'], default: 'pending', index: true },
    attempts: { type: Number, default: 0 },
    lockedAt: { type: Date, default: null },
    nextAttemptAt: { type: Date, default: Date.now, index: true },
    lastAttemptAt: { type: Date, default: null },
    idempotencyKey: { type: String, default: null, index: true },
    result: { type: mongoose.Schema.Types.Mixed, default: null },
    error: { type: String, default: '', maxlength: 1000 },
    createdAt: { type: Date, default: Date.now },
    processedAt: { type: Date, default: null }
});

aiAnalysisQueueSchema.index({ company: 1, status: 1, createdAt: 1 });
aiAnalysisQueueSchema.index({ status: 1, nextAttemptAt: 1, createdAt: 1 });
module.exports = mongoose.model('AIAnalysisQueue', aiAnalysisQueueSchema);
