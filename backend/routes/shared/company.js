const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { protect, authorize } = require('../../middleware/auth');
const Company = require('../../models/company');
const auditHelper = require('../../utils/auditHelper');
const User = require('../../models/User');
const Customization = require('../../models/Customization');
const PlatformSetting = require('../../models/PlatformSetting');
const localServerActivationService = require('../../services/localServerActivationService');

// Company name and logo are non-sensitive tenant branding needed by every
// authenticated role for the application shell.
router.get('/branding', protect, async (req, res, next) => {
    try {
        const [company, customization] = await Promise.all([
            Company.findById(req.user.company).select('name receiptTemplate.logoUrl').lean(),
            Customization.findOne({ company: req.user.company }).select('receiptTemplate.logoUrl').lean()
        ]);
        if (!company) return res.status(404).json({ success: false, error: 'Company not found' });
        res.json({
            success: true,
            branding: {
                companyName: company.name,
                logoUrl: customization?.receiptTemplate?.logoUrl || company.receiptTemplate?.logoUrl || null
            }
        });
    } catch (err) { next(err); }
});

router.get('/access-settings', protect, async (req, res, next) => {
    try {
        const company = await Company.findById(req.user.company).select('settings.managerAccess').lean();
        res.json({ success: true, managerAccess: company?.settings?.managerAccess || { warehouses: false, users: false, taskPermissions: false, applications: false } });
    } catch (err) { next(err); }
});

router.get('/languages', protect, async (req, res, next) => {
    try {
        const settings = await PlatformSetting.findOne({ key: 'global' }).select('defaultLanguage supportedLanguages translations').lean();
        res.json({ success: true, defaultLanguage: settings?.defaultLanguage || 'en', supportedLanguages: settings?.supportedLanguages || ['en', 'fr'], translations: settings?.translations || {} });
    } catch (err) { next(err); }
});

// The policy status is safe for any authenticated user; the password hash is never returned.
router.get('/report-accounting-security/status', protect, async (req, res, next) => {
    try {
        const company = await Company.findById(req.user.company).select('settings.reportAccountingSecurity').lean();
        res.json({ success: true, security: company?.settings?.reportAccountingSecurity || { enabled: false, scope: 'both' } });
    } catch (err) { next(err); }
});

router.post('/report-accounting-security/verify', protect, async (req, res, next) => {
    try {
        const section = String(req.body.section || '');
        if (!['reports', 'accounting'].includes(section)) return res.status(400).json({ success: false, error: 'Invalid protected section' });
        const company = await Company.findById(req.user.company).select('+reportAccountingSecurityPassword').lean();
        const policy = company?.settings?.reportAccountingSecurity;
        if (!policy?.enabled || (policy.scope !== 'both' && policy.scope !== section)) return res.json({ success: true, notRequired: true });
        if (!company.reportAccountingSecurityPassword || !(await bcrypt.compare(String(req.body.password || ''), company.reportAccountingSecurityPassword))) return res.status(401).json({ success: false, error: 'Incorrect section password' });
        const sections = policy.scope === 'both' ? ['reports', 'accounting'] : [policy.scope];
        const token = jwt.sign({ id: req.user._id, companyId: req.user.company, purpose: 'report_accounting_access', sections }, process.env.JWT_SECRET, { expiresIn: '10m' });
        res.json({ success: true, token, expiresIn: 600 });
    } catch (err) { next(err); }
});

router.use(protect, authorize('employer'));

router.get('/report-accounting-security', async (req, res, next) => {
    try {
        const company = await Company.findById(req.user.company).select('settings.reportAccountingSecurity +reportAccountingSecurityPassword').lean();
        res.json({ success: true, security: { ...(company?.settings?.reportAccountingSecurity || { enabled: false, scope: 'both' }), passwordSet: Boolean(company?.reportAccountingSecurityPassword) } });
    } catch (err) { next(err); }
});

router.put('/report-accounting-security', async (req, res, next) => {
    try {
        const enabled = Boolean(req.body.enabled);
        const scope = String(req.body.scope || 'both');
        if (!['reports', 'accounting', 'both'].includes(scope)) return res.status(400).json({ success: false, error: 'Choose reports, accounting, or both' });
        const company = await Company.findById(req.user.company).select('+reportAccountingSecurityPassword');
        if (!company) return res.status(404).json({ success: false, error: 'Company not found' });
        const password = String(req.body.password || '');
        if (req.body.reset === true) company.reportAccountingSecurityPassword = '';
        if (password) {
            if (password.length < 8) return res.status(400).json({ success: false, error: 'Section password must be at least 8 characters' });
            company.reportAccountingSecurityPassword = await bcrypt.hash(password, 12);
        } else if (enabled && !company.reportAccountingSecurityPassword) return res.status(400).json({ success: false, error: 'Set a section password before enabling protection' });
        company.set('settings.reportAccountingSecurity.enabled', enabled);
        company.set('settings.reportAccountingSecurity.scope', scope);
        await company.save();
        await auditHelper.log(req, { action: 'REPORT_ACCOUNTING_SECURITY_UPDATED', entityType: 'Company', entityId: company._id, entityName: company.name, changes: { enabled, scope, passwordChanged: Boolean(password) } });
        res.json({ success: true, security: { enabled, scope, passwordSet: Boolean(company.reportAccountingSecurityPassword) } });
    } catch (err) { next(err); }
});

router.post('/local-server-activation/request', async (req, res, next) => {
    try {
        const { getCompanyPlan } = require('../../services/subscriptionFeatureService');
        const subscription = await getCompanyPlan(req.user.company);
        if (!(subscription.plan.features || []).includes('local_server')) return res.status(403).json({ success: false, error: 'Local server activation is not included in your current plan', code: 'PLAN_FEATURE_REQUIRED' });
        const result = await localServerActivationService.requestActivation({ company: req.user.company, requestedBy: req.user._id, serverName: req.body.serverName, serverId: req.body.serverId, branchIds: req.body.branchIds });
        res.status(201).json({ success: true, request: { id: result._id, status: result.status, serverName: result.serverName, serverId: result.serverId, requestedBranches: result.requestedBranches } });
    } catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.get('/local-server-activation', async (req, res, next) => {
    try {
        const LocalServerActivation = require('../../models/LocalServerActivation');
        const requests = await LocalServerActivation.find({ company: req.user.company })
            .populate('requestedBranches', 'name code')
            .populate('allowedBranches', 'name code')
            .select('-tokenHash')
            .sort({ createdAt: -1 })
            .limit(20)
            .lean();
        const LocalServerDevice = require('../../models/LocalServerDevice');
        const withCounts = await Promise.all(requests.map(async request => ({ ...request, connectedDevices: await LocalServerDevice.countDocuments({ activation: request._id, blocked: false, lastSeenAt: { $gte: new Date(Date.now() - 86400000) } }) })));
        res.json({ success: true, requests: withCounts });
    } catch (err) { next(err); }
});

router.post('/password-change-request', async (req, res, next) => {
    try {
        const currentPassword = String(req.body.currentPassword || '');
        const newPassword = String(req.body.newPassword || '');
        if (newPassword.length < 8) return res.status(400).json({ success: false, error: 'Password must be at least 8 characters' });
        const company = await Company.findById(req.user.company).select('+password');
        if (!company || !(await company.comparePassword(currentPassword))) return res.status(401).json({ success: false, error: 'Current company password is incorrect' });
        const PlatformApproval = require('../../models/PlatformApproval');
        const existing = await PlatformApproval.findOne({ company: company._id, requestType: 'company_password_change', targetType: 'Company', status: 'pending' });
        if (existing) return res.status(202).json({ success: true, pendingApproval: true, message: 'Company password change is already awaiting Super Admin approval.' });
        const bcrypt = require('bcryptjs');
        await PlatformApproval.create({ company: company._id, requestedBy: req.user._id, requestType: 'company_password_change', targetId: company._id, targetType: 'Company', passwordHash: await bcrypt.hash(newPassword, 12) });
        res.status(202).json({ success: true, pendingApproval: true, message: 'Company password change submitted for Super Admin approval.' });
    } catch (err) { next(err); }
});

router.get('/profile', async (req, res, next) => {
    try {
        const company = await Company.findById(req.user.company);
        if (!company) return res.status(404).json({ success: false, error: 'Not found' });
        const result = company.toObject();
        if (req.branch) {
            const Branch = require('../../models/Branch');
            const branch = await Branch.findOne({ _id: req.branch, company: req.user.company, isActive: true }).select('name code settings').lean();
            if (!branch) return res.status(403).json({ success: false, error: 'Selected branch is not available' });
            result.settings = { ...result.settings, ...(branch.settings?.overrides || {}) };
            result.branchContext = { id: branch._id, name: branch.name, code: branch.code };
        }
        res.json({ success: true, company: result });
    } catch (err) { next(err); }
});

router.put('/profile', async (req, res, next) => {
    try {
        const company = await Company.findById(req.user.company);
        if (!company) return res.status(404).json({ success: false, error: 'Company not found' });
        if (req.body.name !== undefined) company.name = String(req.body.name).trim();
        if (req.body.email !== undefined) {
            const email = String(req.body.email).trim().toLowerCase();
            if (!/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ success: false, error: 'Valid company email required' });
            const duplicate = await Company.findOne({ email, _id: { $ne: company._id } }).select('_id');
            if (duplicate) return res.status(409).json({ success: false, error: 'Company email is already in use' });
            company.email = email;
        }
        if (req.body.phone !== undefined) company.phone = String(req.body.phone).trim();
        if (req.body.address !== undefined) company.address = { ...company.address?.toObject?.(), ...req.body.address };
        company.updatedAt = Date.now();
        await company.save();
        await auditHelper.log(req, { action: 'UPDATE', entityType: 'Company', entityId: company._id, entityName: company.name });
        res.json({ success: true, company });
    } catch (err) { next(err); }
});

router.put('/settings', async (req, res, next) => {
    try {
        const input = req.body.settings || {};
        const company = await Company.findById(req.user.company);
        if (!company) return res.status(404).json({ success: false, error: 'Company not found' });
        let branch = null;
        if (req.branch) {
            const Branch = require('../../models/Branch');
            branch = await Branch.findOne({ _id: req.branch, company: req.user.company, isActive: true });
            if (!branch) return res.status(403).json({ success: false, error: 'Selected branch is not available' });
            if (!branch.settings) branch.settings = {};
            if (!branch.settings.overrides || typeof branch.settings.overrides !== 'object') branch.settings.overrides = {};
        }
        const set = (key, value) => {
            if (value === undefined) return;
            if (!branch) return company.set(`settings.${key}`, value);
            const parts = key.split('.'); let target = branch.settings.overrides;
            while (parts.length > 1) { const part = parts.shift(); if (!target[part] || typeof target[part] !== 'object') target[part] = {}; target = target[part]; }
            target[parts[0]] = value;
        };
        if (input.workingHours !== undefined) {
            if (!input.workingHours || !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.workingHours.start || '') || !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.workingHours.end || '')) return res.status(400).json({ success: false, error: 'Working hours must use HH:MM' });
            set('workingHours.start', input.workingHours.start); set('workingHours.end', input.workingHours.end);
        }
        if (input.attendance !== undefined) {
            const a = input.attendance || {};
            if (a.method !== undefined && !['phone', 'biometric', 'both'].includes(a.method)) return res.status(400).json({ success: false, error: 'Attendance method is invalid' });
            const lat = a.latitude === '' || a.latitude === null || a.latitude === undefined ? null : Number(a.latitude);
            const lng = a.longitude === '' || a.longitude === null || a.longitude === undefined ? null : Number(a.longitude);
            if ((lat !== null && (!Number.isFinite(lat) || lat < -90 || lat > 90)) || (lng !== null && (!Number.isFinite(lng) || lng < -180 || lng > 180))) return res.status(400).json({ success: false, error: 'Attendance coordinates are invalid' });
            if ((lat === null) !== (lng === null)) return res.status(400).json({ success: false, error: 'Both attendance coordinates are required' });
            if (a.radiusMeters !== undefined) { const radius = Number(a.radiusMeters); if (!Number.isFinite(radius) || radius < 10 || radius > 10000) return res.status(400).json({ success: false, error: 'Attendance radius must be between 10 and 10000 metres' }); set('attendance.radiusMeters', radius); }
            if (a.method !== undefined) set('attendance.method', a.method);
            if (lat !== undefined) set('attendance.latitude', lat);
            if (lng !== undefined) set('attendance.longitude', lng);
            if (a.requireLocation !== undefined) set('attendance.requireLocation', Boolean(a.requireLocation));
            if (a.blockSharedPhone !== undefined) set('attendance.blockSharedPhone', Boolean(a.blockSharedPhone));
        }
        if (input.endOfDayReportTime !== undefined) {
            if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(input.endOfDayReportTime)) return res.status(400).json({ success: false, error: 'End-of-day report time must use HH:MM' });
            set('endOfDayReportTime', input.endOfDayReportTime);
        }
        if (input.endOfDayManagerSections !== undefined) {
            const allowedSections = ['goodsBought', 'attendance', 'cashier', 'transfers', 'inventoryAlerts', 'faultyGoods', 'aiInsights'];
            if (!Array.isArray(input.endOfDayManagerSections) || input.endOfDayManagerSections.some(section => !allowedSections.includes(section))) {
                return res.status(400).json({ success: false, error: 'Manager end-of-day sections are invalid' });
            }
            set('endOfDayManagerSections', [...new Set(input.endOfDayManagerSections)]);
        }
        if (input.managerAccess !== undefined) {
            const access = input.managerAccess || {};
            const allowed = ['warehouses', 'users', 'taskPermissions', 'applications'];
            if (Object.keys(access).some(key => !allowed.includes(key)) || Object.values(access).some(value => typeof value !== 'boolean')) return res.status(400).json({ success: false, error: 'Manager access settings are invalid' });
            for (const key of allowed) if (access[key] !== undefined) set(`managerAccess.${key}`, access[key]);
        }
        for (const key of ['autoDeductAbsence', 'autoDeductLate']) if (input[key] !== undefined) {
            if (typeof input[key] !== 'boolean') return res.status(400).json({ success: false, error: `${key} must be true or false` });
            set(key, input[key]);
        }
        for (const key of ['absenceDeductionRate', 'lateDeductionRate', 'earlyDepartureDeductionRate']) if (input[key] !== undefined) {
            const value = Number(input[key]); if (!Number.isFinite(value) || value < 0 || value > 1) return res.status(400).json({ success: false, error: `${key} must be between 0 and 1` }); set(key, value);
        }
        for (const key of ['absenceDeductionAmount', 'lateDeductionAmount', 'earlyDepartureDeductionAmount']) if (input[key] !== undefined) {
            const value = Number(input[key]); if (!Number.isFinite(value) || value < 0) return res.status(400).json({ success: false, error: `${key} must be a non-negative amount` }); set(key, value);
        }
        for (const key of ['absenceDeductionMode', 'lateDeductionMode', 'earlyDepartureDeductionMode']) if (input[key] !== undefined) {
            if (!['percentage', 'fixed'].includes(input[key])) return res.status(400).json({ success: false, error: `${key} must be percentage or fixed` }); set(key, input[key]);
        }
        if (input.lateGraceMinutes !== undefined) { const n=Number(input.lateGraceMinutes); if (!Number.isInteger(n)||n<0||n>240) return res.status(400).json({ success:false,error:'Late grace period must be 0 to 240 minutes' }); set('lateGraceMinutes',n); }
        if (input.earlyDepartureGraceMinutes !== undefined) { const n=Number(input.earlyDepartureGraceMinutes); if (!Number.isInteger(n)||n<0||n>240) return res.status(400).json({ success:false,error:'Early departure grace period must be 0 to 240 minutes' }); set('earlyDepartureGraceMinutes',n); }
        for (const key of ['receiptWhatsAppThreshold', 'advanceManagerLimit', 'advanceMonthlyCap', 'advanceBaseSalaryPercent']) if (input[key] !== undefined) {
            const n=Number(input[key]); if (!Number.isFinite(n)||n<0) return res.status(400).json({ success:false,error:`${key} must be a non-negative number` }); set(key,n);
        }
        if (input.payrollRules && typeof input.payrollRules === 'object') {
            const rules = input.payrollRules;
            const numericRates = ['taxRate', 'pensionEmployeeRate', 'insuranceEmployeeRate'];
            for (const key of numericRates) if (rules[key] !== undefined) { const n = Number(rules[key]); if (!Number.isFinite(n) || n < 0 || n > 1) return res.status(400).json({ success: false, error: `${key} must be between 0 and 1` }); set(`payrollRules.${key}`, n); }
            if (rules.overtimeMultiplier !== undefined) { const n = Number(rules.overtimeMultiplier); if (!Number.isFinite(n) || n < 0 || n > 10) return res.status(400).json({ success: false, error: 'overtimeMultiplier must be between 0 and 10' }); set('payrollRules.overtimeMultiplier', n); }
            for (const key of ['taxEnabled', 'pensionEnabled', 'insuranceEnabled']) if (rules[key] !== undefined) set(`payrollRules.${key}`, !!rules[key]);
        }
        await company.save();
        if (branch) await branch.save();
        await auditHelper.log(req, { action: 'SETTINGS_UPDATE', entityType: 'Company', entityId: company._id, entityName: company.name });
        res.json({ success: true, company });
    } catch (err) { next(err); }
});

router.get('/governance', async (req, res, next) => {
    try {
        const company = await Company.findById(req.user.company).select('governance primaryEmployer');
        res.json({ success: true, governance: company.governance, isPrimaryEmployer: String(company.primaryEmployer) === String(req.user._id) });
    } catch (err) { next(err); }
});

router.get('/governance/profit-shares', async (req, res, next) => {
    try {
        const company = await Company.findById(req.user.company).select('governance settings.currency settings.timezone').lean();
        if (!company) return res.status(404).json({ success: false, error: 'Company not found' });
        const result = await require('../../services/shareholderProfitService').getMonthlyShareholderProfit(company, new Date(), req.query.months);
        res.json({ success: true, ...result });
    } catch (err) { next(err); }
});

router.put('/governance', async (req, res, next) => {
    try {
        const company = await Company.findById(req.user.company);
        if (String(company.primaryEmployer) !== String(req.user._id)) return res.status(403).json({ success: false, error: 'Only the primary employer can change ownership governance' });
        const { structure, shareholders } = req.body;
        if (!['private', 'joint_stock'].includes(structure) || !Array.isArray(shareholders) || shareholders.length > 100) return res.status(400).json({ success: false, error: 'Provide a valid company structure and shareholder list' });
        const cleaned = shareholders.map(s => {
            const name = String(s.name || '').trim().slice(0,120);
            const email = String(s.email || '').trim().toLowerCase().slice(0,160);
            const prior = (company.governance?.shareholders || []).find(owner => owner.email === email && email);
            const signatureStillMatches = prior && prior.name === name;
            return {
                name, email,
                phone: String(s.phone ?? prior?.phone ?? '').trim().slice(0,40),
                address: String(s.address ?? prior?.address ?? '').trim().slice(0,500),
                identificationReference: String(s.identificationReference ?? prior?.identificationReference ?? '').trim().slice(0,120),
                shares: Number(s.shares || 0), ownershipPercent: Number(s.ownershipPercent || 0), votingPercent: Number(s.votingPercent ?? s.ownershipPercent ?? 0),
                signedAt: signatureStillMatches ? prior.signedAt : null,
                signatureCredentialId: signatureStillMatches ? prior.signatureCredentialId : '',
                signatureDeviceType: signatureStillMatches ? prior.signatureDeviceType : '',
                signatureUserVerified: signatureStillMatches ? prior.signatureUserVerified : false
            };
        });
        if (cleaned.some(s => !s.name || !Number.isFinite(s.shares) || s.shares < 0 || !Number.isFinite(s.ownershipPercent) || s.ownershipPercent < 0 || s.ownershipPercent > 100 || !Number.isFinite(s.votingPercent) || s.votingPercent < 0 || s.votingPercent > 100)) return res.status(400).json({ success: false, error: 'Shareholder values are invalid' });
        if (cleaned.reduce((total, s) => total + s.ownershipPercent, 0) > 100.01) return res.status(400).json({ success: false, error: 'Shareholder ownership cannot exceed 100%' });
        company.governance = { structure, shareholders: cleaned, updatedBy: req.user._id, updatedAt: new Date() };
        await company.save();
        await auditHelper.log(req, { action: 'COMPANY_GOVERNANCE_UPDATE', entityType: 'Company', entityId: company._id, entityName: company.name });
        res.json({ success: true, governance: company.governance });
    } catch (err) { next(err); }
});

router.get('/employers', async (req, res, next) => {
    try {
        const company = await Company.findById(req.user.company).select('primaryEmployer');
        const employers = await User.find({ company: req.user.company, role: 'employer', isActive: true }).select('firstName lastName email employerPermissions').lean();
        res.json({ success: true, primaryEmployer: company.primaryEmployer, employers: employers.map(e => ({ ...e, isPrimary: String(e._id) === String(company.primaryEmployer) })) });
    } catch (err) { next(err); }
});

router.put('/employers/:id/permissions', async (req, res, next) => {
    try {
        const company = await Company.findById(req.user.company).select('primaryEmployer');
        if (String(company.primaryEmployer) !== String(req.user._id)) return res.status(403).json({ success: false, error: 'Only the primary employer can delegate co-employer access' });
        const allowed = ['governance','people','workforce','accounting','inventory','operations','communications','analytics','administration'];
        const permissions = [...new Set(Array.isArray(req.body.permissions) ? req.body.permissions : [])];
        if (permissions.some(p => !allowed.includes(p))) return res.status(400).json({ success: false, error: 'Unknown employer access scope' });
        const target = await User.findOne({ _id: req.params.id, company: req.user.company, role: 'employer', isActive: true });
        if (!target) return res.status(404).json({ success: false, error: 'Co-employer not found' });
        if (String(target._id) === String(company.primaryEmployer)) return res.status(400).json({ success: false, error: 'Primary employer access cannot be restricted here' });
        target.employerPermissions = permissions; await target.save();
        await auditHelper.log(req, { action: 'CO_EMPLOYER_ACCESS_UPDATE', entityType: 'User', entityId: target._id, entityName: target.fullName, changes: { after: { permissions } } });
        res.json({ success: true, employer: target.toPublicJSON() });
    } catch (err) { next(err); }
});

module.exports = router;
