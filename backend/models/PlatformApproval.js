const mongoose = require('mongoose');

const schema = new mongoose.Schema({
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    requestType: { type: String, enum: ['branch_deletion', 'warehouse_deletion', 'branch_restore', 'warehouse_restore', 'branch_deactivation', 'warehouse_deactivation', 'employer_password_change', 'company_password_change'], required: true, index: true },
    targetId: { type: mongoose.Schema.Types.ObjectId, default: null },
    targetType: { type: String, enum: ['Branch', 'Warehouse', 'User', 'Company'], required: true },
    passwordHash: { type: String, select: false, default: '' },
    status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending', index: true },
    decisionReason: { type: String, maxlength: 1000, default: '' },
    requestReason: { type: String, maxlength: 1000, default: '' },
    decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'PlatformAdmin', default: null },
    decidedAt: { type: Date, default: null }
}, { timestamps: true });

schema.index({ company: 1, status: 1, createdAt: -1 });
module.exports = mongoose.model('PlatformApproval', schema);
