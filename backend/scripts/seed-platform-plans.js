require('dotenv').config();
const mongoose = require('mongoose');
const SubscriptionPlan = require('../models/SubscriptionPlan');

(async () => {
    if (!process.env.MONGODB_URI) throw new Error('Set MONGODB_URI');
    await mongoose.connect(process.env.MONGODB_URI);
    const plans = [
        { key: 'starter', name: 'Starter', prices: { XAF: { monthly: 5000, annual: 50000 }, XOF: { monthly: 5000, annual: 50000 }, USD: { monthly: null, annual: null } } },
        { key: 'growth', name: 'Growth', prices: { XAF: { monthly: 12500, annual: 125000 }, XOF: { monthly: 12500, annual: 125000 }, USD: { monthly: null, annual: null } } },
        { key: 'business', name: 'Business', prices: { XAF: { monthly: 30000, annual: 300000 }, XOF: { monthly: 30000, annual: 300000 }, USD: { monthly: null, annual: null } } },
        { key: 'enterprise', name: 'Enterprise', prices: { XAF: { monthly: null, annual: null }, XOF: { monthly: null, annual: null }, USD: { monthly: null, annual: null } } }
    ];
    for (const plan of plans) await SubscriptionPlan.findOneAndUpdate({ key: plan.key }, plan, { upsert: true, new: true, setDefaultsOnInsert: true });
    console.log('Platform plans seeded. XAF and XOF remain separate currencies.');
    await mongoose.disconnect();
})().catch(async error => { console.error(error.message); try { await mongoose.disconnect(); } catch {} process.exitCode = 1; });
