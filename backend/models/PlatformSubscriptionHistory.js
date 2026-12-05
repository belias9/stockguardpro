const mongoose = require('mongoose');

// Immutable platform-facing snapshots; stores plan/status metadata only.
const platformSubscriptionHistorySchema = new mongoose.Schema({
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    subscription: { type: mongoose.Schema.Types.ObjectId, ref: 'Subscription', required: true, index: true },
    plan: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionPlan', default: null },
    planName: { type: String, default: '' },
    status: { type: String, required: true },
    billingCycle: { type: String, default: null },
    currency: { type: String, enum: ['XAF', 'XOF', 'USD'], default: null },
    startsAt: { type: Date, default: null },
    expiresAt: { type: Date, default: null },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: 'PlatformAdmin', default: null },
    reason: { type: String, maxlength: 500, default: null },
    action: { type: String, required: true, maxlength: 80 }
}, { timestamps: true, versionKey: false });

platformSubscriptionHistorySchema.index({ company: 1, createdAt: -1 });
module.exports = mongoose.model('PlatformSubscriptionHistory', platformSubscriptionHistorySchema);
