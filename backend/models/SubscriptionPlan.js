const mongoose = require('mongoose');

const subscriptionPlanSchema = new mongoose.Schema({
    key: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    features: { type: [String], default: [] },
    limits: { type: Map, of: Number, default: {} },
    prices: {
        XAF: { monthly: { type: Number, default: null }, annual: { type: Number, default: null } },
        XOF: { monthly: { type: Number, default: null }, annual: { type: Number, default: null } },
        USD: { monthly: { type: Number, default: null }, annual: { type: Number, default: null } }
    },
    active: { type: Boolean, default: true }
}, { timestamps: true });

module.exports = mongoose.model('SubscriptionPlan', subscriptionPlanSchema);
