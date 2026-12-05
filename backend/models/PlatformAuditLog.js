const mongoose = require('mongoose');

// Platform-level metadata only. Never store customer-company transaction data here.
const platformAuditLogSchema = new mongoose.Schema({
    actor: { type: mongoose.Schema.Types.ObjectId, ref: 'PlatformAdmin', default: null, index: true },
    actorRole: { type: String, enum: ['super_admin', 'analytics_super_admin', 'operations_admin', 'billing_manager', 'support_agent', 'technical_admin', 'auditor', 'support', 'system'], required: true },
    action: { type: String, required: true, maxlength: 80, index: true },
    targetType: { type: String, enum: ['company', 'subscription', 'platform_payment', 'platform_account', 'system'], required: true },
    targetId: { type: String, default: null, maxlength: 100 },
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', default: null, index: true },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
    outcome: { type: String, enum: ['success', 'failure', 'info'], default: 'success' },
    reason: { type: String, maxlength: 500, default: null },
    ipAddress: { type: String, default: null, maxlength: 64 }
}, { timestamps: true, versionKey: false });

platformAuditLogSchema.index({ createdAt: -1 });
platformAuditLogSchema.index({ action: 1, createdAt: -1 });
platformAuditLogSchema.index({ targetType: 1, createdAt: -1 });

module.exports = mongoose.model('PlatformAuditLog', platformAuditLogSchema);
