const mongoose = require('mongoose');

// Platform-level metadata only. Never store customer-company transaction data here.
const platformAuditLogSchema = new mongoose.Schema({
    actor: { type: mongoose.Schema.Types.ObjectId, ref: 'PlatformAdmin', default: null, index: true },
    actorRole: { type: String, enum: ['super_admin', 'support', 'system'], required: true },
    action: { type: String, required: true, maxlength: 80, index: true },
    targetType: { type: String, enum: ['company', 'subscription', 'platform_payment', 'platform_account', 'system'], required: true },
    targetId: { type: String, default: null, maxlength: 100 },
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', default: null, index: true },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
    ipAddress: { type: String, default: null, maxlength: 64 }
}, { timestamps: true, versionKey: false });

platformAuditLogSchema.index({ createdAt: -1 });

module.exports = mongoose.model('PlatformAuditLog', platformAuditLogSchema);
