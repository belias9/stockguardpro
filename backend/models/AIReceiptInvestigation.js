const mongoose = require('mongoose');

const inspectionHistorySchema = new mongoose.Schema({
    action: { type: String, enum: ['created', 'inspected', 'reopened', 'resolved'], required: true },
    status: { type: String, default: '' },
    notes: { type: String, default: '', maxlength: 2000 },
    resolution: { type: String, default: '', maxlength: 2000 },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    actorName: { type: String, default: '' },
    at: { type: Date, default: Date.now }
}, { _id: false });

const investigationSchema = new mongoose.Schema({
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    branch: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', default: null, index: true },
    receipt: { type: mongoose.Schema.Types.ObjectId, ref: 'Receipt', required: true },
    receiptNumber: { type: String, required: true },
    transactionId: { type: String, default: '' },
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    employeeName: { type: String, default: '' },
    transactionDate: { type: Date, required: true },
    reportedIssue: { type: String, required: true, maxlength: 500 },
    reason: { type: String, required: true, maxlength: 1000 },
    inspectionStatus: { type: String, enum: ['awaiting_inspection', 'inspected'], default: 'awaiting_inspection' },
    inspectionNotes: { type: String, default: '', maxlength: 2000 },
    faultStatus: { type: String, enum: ['unconfirmed', 'confirmed_correct', 'confirmed_faulty'], default: 'unconfirmed' },
    resolution: { type: String, default: '', maxlength: 2000 },
    confirmedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    confirmedByName: { type: String, default: '' },
    resolvedAt: { type: Date, default: null },
    createdAt: { type: Date, default: Date.now },
    updatedAt: { type: Date, default: Date.now }
    ,inspectionHistory: { type: [inspectionHistorySchema], default: [] }
});

investigationSchema.index({ company: 1, receipt: 1, reason: 1 }, { unique: true });
investigationSchema.pre('save', function (next) { this.updatedAt = new Date(); next(); });
module.exports = mongoose.model('AIReceiptInvestigation', investigationSchema);
