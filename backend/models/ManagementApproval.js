const mongoose = require('mongoose');

const managementApprovalSchema = new mongoose.Schema({
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    branch: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', default: null },
    type: { type: String, enum: ['branch_assignment', 'warehouse_assignment', 'branch_manager_assignment', 'warehouse_manager_assignment', 'role_assignment', 'task_permission', 'stock_adjustment', 'receipt_edit'], required: true },
    targetUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    payload: { type: mongoose.Schema.Types.Mixed, required: true },
    status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending', index: true },
    decisionBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    decisionAt: { type: Date, default: null },
    reason: { type: String, default: '', maxlength: 500 }
}, { timestamps: true });

module.exports = mongoose.model('ManagementApproval', managementApprovalSchema);
