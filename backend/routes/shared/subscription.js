const express = require('express');
const router = express.Router();
const { protect, authorize } = require('../../middleware/auth');
const SubscriptionPlan = require('../../models/SubscriptionPlan');
const Subscription = require('../../models/Subscription');
const PlatformPayment = require('../../models/PlatformPayment');
const mongoose = require('mongoose');
const PlatformSetting = require('../../models/PlatformSetting');
const { isEnabled } = require('../../config/featureAvailability');
const mtnMomoService = require('../../services/mtnMomoService');
const orangeMoneyService = require('../../services/orangeMoneyService');

const paymentProviders = Object.freeze({ mtn_momo: mtnMomoService, orange_money: orangeMoneyService });

router.use(protect, authorize('employer'));
router.get('/plans', async (req, res, next) => { try { res.json({ success: true, plans: await SubscriptionPlan.find({ active: true }).lean() }); } catch (e) { next(e); } });
router.get('/current', async (req, res, next) => { try { const [subscription, setting] = await Promise.all([Subscription.findOne({ company: req.user.company }).populate('plan').lean(), PlatformSetting.findOne({ key: 'global' }).select('mobileMoneyUssdCode').lean()]); res.json({ success: true, subscription, mobileMoneyUssdCode: setting?.mobileMoneyUssdCode || process.env.MOBILE_MONEY_USSD_CODE || '*126#' }); } catch (e) { next(e); } });
router.get('/payments', async (req, res, next) => { try { res.json({ success: true, payments: await PlatformPayment.find({ company: req.user.company }).sort({ createdAt: -1 }).lean() }); } catch (e) { next(e); } });
router.post('/payments', async (req, res, next) => {
    try {
        if (!isEnabled('payment')) return res.status(503).json({ success: false, error: 'Online payment integration is currently paused. Contact the platform administrator for manual subscription instructions.' });
        const { amount, currency, method, provider, reference, payerPhone, evidenceUrl, planId, billingCycle = 'monthly' } = req.body;
        if (!Number.isFinite(Number(amount)) || Number(amount) <= 0 || currency !== 'XAF' || !['monthly', 'annual'].includes(billingCycle) || method !== 'mobile_money' || !['mtn_momo', 'orange_money'].includes(provider) || !String(payerPhone || '').trim()) return res.status(400).json({ success: false, error: 'Choose MTN Mobile Money or Orange Money, provide the payer phone number and use XAF' });
        const providerService = paymentProviders[provider];
        if (!providerService?.configured()) return res.status(503).json({ success: false, error: `${provider === 'orange_money' ? 'Orange Money Cameroon' : 'MTN Mobile Money'} credentials are not configured on the backend` });
        if (planId && !mongoose.Types.ObjectId.isValid(planId)) return res.status(400).json({ success: false, error: 'Invalid plan' });
        let subscription = await Subscription.findOne({ company: req.user.company });
        if (!subscription && !planId) return res.status(400).json({ success: false, error: 'Choose a subscription plan before paying' });
        const plan = await SubscriptionPlan.findOne({ _id: planId || subscription.plan, active: true });
        if (!plan) return res.status(404).json({ success: false, error: 'Selected plan is unavailable' });
        const expected = plan.prices?.[currency]?.[billingCycle];
        if (expected === null || expected === undefined || Number(expected) !== Number(amount)) return res.status(400).json({ success: false, error: 'Payment amount does not match the selected plan and billing cycle' });
        if (!subscription) subscription = await Subscription.create({ company: req.user.company, plan: plan._id, billingCycle, currency, status: 'pending_payment', accessPolicy: 'full' });
        if (subscription.currency !== currency) { subscription.currency = currency; subscription.plan = plan._id; subscription.billingCycle = billingCycle; }
        let providerResult = null;
        providerResult = await providerService.requestToPay({ amount: Number(amount), phoneNumber: payerPhone, externalId: `${req.user.company}-${Date.now()}`, payerMessage: `StockGuardPro ${billingCycle} subscription`, payeeNote: String(reference || '').slice(0, 160), description: `StockGuardPro ${billingCycle} subscription` });
        const payment = await PlatformPayment.create({ company: req.user.company, subscription: subscription._id, requestedPlan: plan._id, billingCycle, amount: Number(amount), currency, method, provider, reference: String(reference || providerResult?.referenceId || '').slice(0, 160), providerTransactionId: providerResult?.referenceId || null, evidenceUrl: evidenceUrl || null });
        subscription.status = 'pending_payment'; await subscription.save();
        res.status(201).json({ success: true, payment });
    } catch (e) { next(e); }
});
router.get('/payments/:id/status', async (req, res, next) => {
    try {
        const payment = await PlatformPayment.findOne({ _id: req.params.id, company: req.user.company });
        if (!payment) return res.status(404).json({ success: false, error: 'Payment not found' });
        const providerService = paymentProviders[payment.provider];
        if (!providerService || !payment.providerTransactionId) return res.json({ success: true, status: payment.status, provider: payment.provider });
        const result = await providerService.getPaymentStatus(payment.providerTransactionId);
        const status = String(result.status || result.transactionStatus || result.confirmtxnstatus || '').toLowerCase();
        if (['successful', 'successfull', 'success', 'completed'].includes(status)) {
            payment.status = 'verified'; payment.verifiedAt = new Date(); await payment.save();
            const subscription = await Subscription.findById(payment.subscription);
            if (subscription) {
                const started = new Date(); const expires = new Date(started);
                if (subscription.billingCycle === 'annual') expires.setUTCFullYear(expires.getUTCFullYear() + 1); else expires.setUTCMonth(expires.getUTCMonth() + 1);
                subscription.status = 'active'; subscription.startedAt = started; subscription.expiresAt = expires; subscription.trialEndsAt = null; await subscription.save();
            }
        } else if (['failed', 'rejected', 'expired', 'cancelled', 'canceled'].includes(status)) { payment.status = 'failed'; await payment.save(); }
        res.json({ success: true, status: payment.status, providerStatus: result.status || result.transactionStatus || 'pending', payment });
    } catch (e) { next(e); }
});
module.exports = router;
