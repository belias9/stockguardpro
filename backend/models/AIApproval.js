const mongoose = require('mongoose');

const aiApprovalSchema = new mongoose.Schema({
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    branch: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', default: null, index: true },
    requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    module: { type: String, required: true, enum: ['inventory', 'finance', 'payroll', 'receipt', 'purchasing', 'workforce', 'other'] },
    operation: { type: String, required: true, maxlength: 160 },
    reason: { type: String, required: true, maxlength: 2000 },
    affectedRecords: [{ type: mongoose.Schema.Types.ObjectId }],
    expectedConsequences: { type: String, maxlength: 2000, default: '' },
    risks: { type: String, maxlength: 2000, default: '' },
    requestingEngine: { type: String, default: 'general-manager', maxlength: 100 },
    status: { type: String, enum: ['pending', 'approved', 'rejected', 'cancelled'], default: 'pending', index: true },
    decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    decisionReason: { type: String, maxlength: 1000, default: '' },
    decidedAt: { type: Date, default: null },
    createdAt: { type: Date, default: Date.now }
});

aiApprovalSchema.index({ company: 1, status: 1, createdAt: -1 });
aiApprovalSchema.index({ company: 1, branch: 1, status: 1, createdAt: -1 });
module.exports = mongoose.model('AIApproval', aiApprovalSchema);
