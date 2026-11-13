const mongoose = require('mongoose');

const platformPaymentSchema = new mongoose.Schema({
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    subscription: { type: mongoose.Schema.Types.ObjectId, ref: 'Subscription', required: true },
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, enum: ['XAF', 'XOF', 'USD'], required: true },
    method: { type: String, enum: ['manual', 'mobile_money', 'card', 'bank_transfer', 'provider'], required: true },
    provider: { type: String, default: '' },
    reference: { type: String, required: true },
    evidenceUrl: { type: String, default: null },
    status: { type: String, enum: ['pending', 'verified', 'rejected', 'failed'], default: 'pending', index: true },
    rejectionReason: { type: String, default: null },
    verifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'PlatformAdmin', default: null },
    verifiedAt: Date
}, { timestamps: true });

platformPaymentSchema.index({ company: 1, createdAt: -1 });
module.exports = mongoose.model('PlatformPayment', platformPaymentSchema);
