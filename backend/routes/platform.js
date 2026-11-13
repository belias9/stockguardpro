const express = require('express');
const jwt = require('jsonwebtoken');
const router = express.Router();
const PlatformAdmin = require('../models/PlatformAdmin');
const Company = require('../models/company');
const Subscription = require('../models/Subscription');
const SubscriptionPlan = require('../models/SubscriptionPlan');
const PlatformPayment = require('../models/PlatformPayment');
const PlatformAuditLog = require('../models/PlatformAuditLog');
const platformService = require('../services/platformService');
const { protectPlatform, platformRole } = require('../middleware/platformAuth');
const { authLimiter } = require('../middleware/ratelimiter');

router.post('/auth/login', authLimiter, async (req, res, next) => {
    try {
        if (!process.env.PLATFORM_JWT_SECRET) return res.status(503).json({ success: false, error: 'Platform authentication is not configured' });
        const admin = await PlatformAdmin.findOne({ email: String(req.body.email || '').toLowerCase() }).select('+password');
        if (!admin || !(await admin.comparePassword(req.body.password || ''))) return res.status(401).json({ success: false, error: 'Invalid platform credentials' });
        admin.lastLoginAt = new Date(); admin.lastLoginIp = req.ip; await admin.save();
        const token = jwt.sign({ id: admin._id, role: admin.role }, process.env.PLATFORM_JWT_SECRET, { expiresIn: '8h' });
        res.json({ success: true, token, admin: { id: admin._id, name: admin.name, email: admin.email, role: admin.role } });
    } catch (e) { next(e); }
});

router.use(protectPlatform);
router.get('/overview', platformRole('super_admin', 'support'), async (req, res, next) => {
    try {
        const [total, active, suspended, trial, expired, pendingPayments, plans] = await Promise.all([
            Company.countDocuments(), Company.countDocuments({ isActive: true }), Company.countDocuments({ isActive: false }),
            Subscription.countDocuments({ status: 'trial' }), Subscription.countDocuments({ status: 'expired' }),
            PlatformPayment.countDocuments({ status: 'pending' }), SubscriptionPlan.countDocuments({ active: true })
        ]);
        res.json({ success: true, metrics: { totalCompanies: total, activeCompanies: active, suspendedCompanies: suspended, trialCompanies: trial, expiredSubscriptions: expired, pendingPayments, activePlans: plans } });
    } catch (e) { next(e); }
});
router.get('/companies', platformRole('super_admin', 'support'), async (req, res, next) => {
    try {
        const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
        const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 50));
        const [companies, total] = await Promise.all([
            Company.find().select('name email phone isActive isOnboarding createdAt').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
            Company.countDocuments()
        ]);
        const subscriptions = await Subscription.find({ company: { $in: companies.map(company => company._id) } }).populate('plan', 'name key').select('company status currency billingCycle expiresAt plan').lean();
        const subscriptionByCompany = new Map(subscriptions.map(subscription => [String(subscription.company), subscription]));
        const rows = companies.map(company => ({ ...company, subscription: subscriptionByCompany.get(String(company._id)) || null }));
        res.json({ success: true, companies: rows, total, page, pages: Math.ceil(total / limit) });
    } catch (e) { next(e); }
});
router.put('/companies/:id/status', platformRole('super_admin'), async (req, res, next) => {
    try {
        if (!['active', 'suspended'].includes(req.body.status)) return res.status(400).json({ success: false, error: 'Status must be active or suspended' });
        const company = await Company.findById(req.params.id);
        if (!company) return res.status(404).json({ success: false, error: 'Company not found' });
        company.isActive = req.body.status === 'active';
        await company.save();
        await platformService.writeAudit(req, { action: company.isActive ? 'COMPANY_ACCESS_REACTIVATED' : 'COMPANY_ACCESS_SUSPENDED', targetType: 'company', targetId: String(company._id), company: company._id, metadata: { isActive: company.isActive } });
        res.json({ success: true, company: { id: company._id, isActive: company.isActive } });
    } catch (e) { next(e); }
});
router.get('/plans', async (req, res, next) => { try { res.json({ success: true, plans: await SubscriptionPlan.find({ active: true }).lean() }); } catch (e) { next(e); } });
router.get('/payments', platformRole('super_admin'), async (req, res, next) => { try { res.json({ success: true, payments: await PlatformPayment.find().populate('company', 'name').sort({ createdAt: -1 }).limit(200).lean() }); } catch (e) { next(e); } });
router.post('/payments/:id/verify', platformRole('super_admin'), async (req, res, next) => {
    try {
        const result = await platformService.reviewPlatformPayment(req, req.params.id, 'verify');
        res.json({ success: true, payment: result.payment, subscription: result.subscription });
    } catch (e) { if (e.status) return res.status(e.status).json({ success: false, error: e.message }); next(e); }
});
router.post('/payments/:id/reject', platformRole('super_admin'), async (req, res, next) => {
    try {
        const result = await platformService.reviewPlatformPayment(req, req.params.id, 'reject', req.body.reason);
        res.json({ success: true, payment: result.payment });
    } catch (e) { if (e.status) return res.status(e.status).json({ success: false, error: e.message }); next(e); }
});
router.get('/audit', platformRole('super_admin'), async (req, res, next) => {
    try {
        const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
        const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 50));
        const query = {};
        if (req.query.action) query.action = String(req.query.action).slice(0, 80);
        const [events, total] = await Promise.all([
            PlatformAuditLog.find(query).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
            PlatformAuditLog.countDocuments(query)
        ]);
        res.json({ success: true, events, total, page, pages: Math.ceil(total / limit) });
    } catch (e) { next(e); }
});

module.exports = router;
