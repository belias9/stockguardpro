const express = require('express');
const router = express.Router();
const { protect, authorize } = require('../../middleware/auth');
const SubscriptionPlan = require('../../models/SubscriptionPlan');
const Subscription = require('../../models/Subscription');
const PlatformPayment = require('../../models/PlatformPayment');

router.use(protect, authorize('employer'));
router.get('/plans', async (req, res, next) => { try { res.json({ success: true, plans: await SubscriptionPlan.find({ active: true }).lean() }); } catch (e) { next(e); } });
router.get('/current', async (req, res, next) => { try { res.json({ success: true, subscription: await Subscription.findOne({ company: req.user.company }).populate('plan').lean() }); } catch (e) { next(e); } });
router.get('/payments', async (req, res, next) => { try { res.json({ success: true, payments: await PlatformPayment.find({ company: req.user.company }).sort({ createdAt: -1 }).lean() }); } catch (e) { next(e); } });
router.post('/payments', async (req, res, next) => {
    try {
        const subscription = await Subscription.findOne({ company: req.user.company });
        if (!subscription) return res.status(400).json({ success: false, error: 'Subscription has not been provisioned yet' });
        const { amount, currency, method, reference, evidenceUrl } = req.body;
        if (!Number.isFinite(Number(amount)) || Number(amount) <= 0 || !['XAF', 'XOF', 'USD'].includes(currency) || currency !== subscription.currency || !['manual', 'mobile_money', 'card', 'bank_transfer', 'provider'].includes(method) || !String(reference).trim()) return res.status(400).json({ success: false, error: 'Valid positive payment amount, subscription currency, method, and reference are required' });
        const payment = await PlatformPayment.create({ company: req.user.company, subscription: subscription._id, amount: Number(amount), currency, method, reference: String(reference).slice(0, 160), evidenceUrl: evidenceUrl || null });
        subscription.status = 'pending_payment'; await subscription.save();
        res.status(201).json({ success: true, payment });
    } catch (e) { next(e); }
});
module.exports = router;
