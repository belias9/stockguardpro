const mongoose = require('mongoose');

const aiActivitySchema = new mongoose.Schema({
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    branch: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', default: null, index: true },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    action: { type: String, required: true, maxlength: 120 },
    status: { type: String, enum: ['completed', 'failed', 'rejected', 'pending'], required: true },
    source: { type: String, enum: ['deterministic', 'openai', 'user'], default: 'deterministic' },
    request: { type: String, maxlength: 2000, default: '' },
    resultSummary: { type: String, maxlength: 2000, default: '' },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
    createdAt: { type: Date, default: Date.now }
});

aiActivitySchema.index({ company: 1, createdAt: -1 });
aiActivitySchema.index({ company: 1, branch: 1, createdAt: -1 });
aiActivitySchema.index({ company: 1, action: 1, createdAt: -1 });
aiActivitySchema.index({ company: 1, action: 1, 'metadata.periodKey': 1 });

module.exports = mongoose.model('AIActivity', aiActivitySchema);
