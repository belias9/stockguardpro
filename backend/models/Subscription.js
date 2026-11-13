const mongoose = require('mongoose');

const subscriptionSchema = new mongoose.Schema({
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, unique: true, index: true },
    plan: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionPlan', required: true },
    billingCycle: { type: String, enum: ['monthly', 'annual'], default: 'monthly' },
    currency: { type: String, enum: ['XAF', 'XOF', 'USD'], required: true },
    status: { type: String, enum: ['trial', 'pending_payment', 'active', 'past_due', 'grace_period', 'expired', 'suspended', 'cancelled'], default: 'trial', index: true },
    trialStartedAt: Date,
    trialEndsAt: Date,
    startedAt: Date,
    expiresAt: Date,
    gracePeriodDays: { type: Number, default: 3 },
    accessPolicy: { type: String, enum: ['full', 'read_only', 'restricted'], default: 'full' },
    cancelledAt: Date,
    cancelledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'PlatformAdmin' }
}, { timestamps: true });

subscriptionSchema.index({ status: 1, expiresAt: 1 });
module.exports = mongoose.model('Subscription', subscriptionSchema);
