const express = require('express');
const router = express.Router();
const { protect, authorize } = require('../../middleware/auth');
const SubscriptionPlan = require('../../models/SubscriptionPlan');
const Subscription = require('../../models/Subscription');
const PlatformPayment = require('../../models/PlatformPayment');
const mongoose = require('mongoose');
const PlatformSetting = require('../../models/PlatformSetting');

router.use(protect, authorize('employer'));
router.get('/plans', async (req, res, next) => { try { res.json({ success: true, plans: await SubscriptionPlan.find({ active: true }).lean() }); } catch (e) { next(e); } });
router.get('/current', async (req, res, next) => { try { const [subscription, setting] = await Promise.all([Subscription.findOne({ company: req.user.company }).populate('plan').lean(), PlatformSetting.findOne({ key: 'global' }).select('mobileMoneyUssdCode').lean()]); res.json({ success: true, subscription, mobileMoneyUssdCode: setting?.mobileMoneyUssdCode || process.env.MOBILE_MONEY_USSD_CODE || '*126#' }); } catch (e) { next(e); } });
router.get('/payments', async (req, res, next) => { try { res.json({ success: true, payments: await PlatformPayment.find({ company: req.user.company }).sort({ createdAt: -1 }).lean() }); } catch (e) { next(e); } });
router.post('/payments', async (req, res, next) => {
    try {
        const { amount, currency, method, reference, evidenceUrl, planId, billingCycle = 'monthly' } = req.body;
        if (!Number.isFinite(Number(amount)) || Number(amount) <= 0 || !['XAF', 'XOF', 'USD'].includes(currency) || !['monthly', 'annual'].includes(billingCycle) || !['manual', 'mobile_money', 'card', 'bank_transfer', 'provider'].includes(method) || !String(reference).trim()) return res.status(400).json({ success: false, error: 'Valid amount, currency, billing cycle, payment method and reference are required' });
        if (planId && !mongoose.Types.ObjectId.isValid(planId)) return res.status(400).json({ success: false, error: 'Invalid plan' });
        let subscription = await Subscription.findOne({ company: req.user.company });
        if (!subscription && !planId) return res.status(400).json({ success: false, error: 'Choose a subscription plan before paying' });
        const plan = await SubscriptionPlan.findOne({ _id: planId || subscription.plan, active: true });
        if (!plan) return res.status(404).json({ success: false, error: 'Selected plan is unavailable' });
        const expected = plan.prices?.[currency]?.[billingCycle];
        if (expected === null || expected === undefined || Number(expected) !== Number(amount)) return res.status(400).json({ success: false, error: 'Payment amount does not match the selected plan and billing cycle' });
        if (!subscription) subscription = await Subscription.create({ company: req.user.company, plan: plan._id, billingCycle, currency, status: 'pending_payment', accessPolicy: 'full' });
        if (subscription.currency !== currency) { subscription.currency = currency; subscription.plan = plan._id; subscription.billingCycle = billingCycle; }
        const payment = await PlatformPayment.create({ company: req.user.company, subscription: subscription._id, requestedPlan: plan._id, billingCycle, amount: Number(amount), currency, method, reference: String(reference).slice(0, 160), evidenceUrl: evidenceUrl || null });
        subscription.status = 'pending_payment'; await subscription.save();
        res.status(201).json({ success: true, payment });
    } catch (e) { next(e); }
});
module.exports = router;
