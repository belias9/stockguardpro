const mongoose = require('mongoose');

const aiInsightSchema = new mongoose.Schema({
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    branch: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', default: null, index: true },
    kind: { type: String, enum: ['fact', 'calculation', 'prediction', 'recommendation', 'anomaly', 'approval_required'], required: true },
    priority: { type: String, enum: ['critical', 'high', 'medium', 'low', 'info'], default: 'info' },
    status: { type: String, enum: ['open', 'acknowledged', 'resolved'], default: 'open', index: true },
    title: { type: String, required: true, maxlength: 180 },
    summary: { type: String, required: true, maxlength: 2000 },
    evidence: [{ label: String, value: mongoose.Schema.Types.Mixed, source: String }],
    period: { start: Date, end: Date, comparisonStart: Date, comparisonEnd: Date },
    generatedBy: { type: String, enum: ['deterministic', 'openai'], default: 'deterministic' },
    acknowledgedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    acknowledgedAt: { type: Date, default: null },
    createdAt: { type: Date, default: Date.now },
    updatedAt: { type: Date, default: Date.now }
});

aiInsightSchema.index({ company: 1, status: 1, createdAt: -1 });
aiInsightSchema.index({ company: 1, branch: 1, kind: 1, createdAt: -1 });
aiInsightSchema.pre('save', function (next) { this.updatedAt = new Date(); next(); });

module.exports = mongoose.model('AIInsight', aiInsightSchema);
