/**
 * Authentication & Authorization Middleware
 * 4-dimension access control: auth → role → function → branch.
 */
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const logger = require('../utils/logger');

const requireRecentReauth = (req, res, next) => {
    const token = String(req.headers['x-reauth-token'] || '').trim();
    if (!token) return res.status(428).json({ success: false, error: 'Password verification is required', code: 'REAUTH_REQUIRED' });
    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        if (decoded.purpose !== 'sensitive_reauth' || String(decoded.id) !== String(req.user?._id) || String(decoded.companyId) !== String(req.user?.company)) throw new Error('Invalid re-authentication token');
        next();
    } catch (_) { return res.status(428).json({ success: false, error: 'Password verification has expired', code: 'REAUTH_REQUIRED' }); }
};

const requireReportAccountingAccess = (section) => async (req, res, next) => {
    try {
        const Company = require('../models/company');
        const company = await Company.findById(req.user.company).select('settings.reportAccountingSecurity reportAccountingSecurityPassword');
        const policy = company?.settings?.reportAccountingSecurity;
        if (!policy?.enabled || (policy.scope !== 'both' && policy.scope !== section)) return next();
        const token = String(req.headers['x-report-accounting-token'] || '').trim();
        if (!token) return res.status(428).json({ success: false, error: 'Section password is required', code: 'REPORT_ACCOUNTING_PASSWORD_REQUIRED' });
        const jwt = require('jsonwebtoken');
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        if (decoded.purpose !== 'report_accounting_access' || String(decoded.id) !== String(req.user._id) || String(decoded.companyId) !== String(req.user.company) || !decoded.sections?.includes(section)) throw new Error('Invalid section password token');
        next();
    } catch (_) { return res.status(428).json({ success: false, error: 'Section password has expired', code: 'REPORT_ACCOUNTING_PASSWORD_REQUIRED' }); }
};

const denySensitiveLocalEmployeeAccess = (req, res, next) => {
    if (process.env.APP_MODE === 'local' && req.user?.role !== 'employer') return res.status(403).json({ success: false, error: 'This sensitive page is hidden for employee accounts on the company LAN', code: 'LOCAL_PRIVACY_RESTRICTED' });
    next();
};

// ============================================================
// protect — verify JWT, attach req.user
// ============================================================
const protect = async (req, res, next) => {
    try {
        let token;

        if (req.headers.authorization?.startsWith('Bearer ')) {
            token = req.headers.authorization.split(' ')[1];
        }

        if (!token) {
            return res.status(401).json({
                success: false,
                error: 'Not authorized — no token'
            });
        }

        let decoded;
        try {
            decoded = jwt.verify(token, process.env.JWT_SECRET);
        } catch (err) {
            const message = err.name === 'TokenExpiredError'
                ? 'Token expired'
                : 'Invalid token';
            return res.status(401).json({ success: false, error: message });
        }

        const user = await User.findById(decoded.id).select('-password');

        if (!user) {
            return res.status(401).json({ success: false, error: 'User no longer exists' });
        }

        if (!user.isActive) {
            return res.status(403).json({ success: false, error: 'Account deactivated' });
        }

        const Company = require('../models/company');
        const company = await Company.findById(user.company).select('isActive primaryEmployer');
        if (!company || !company.isActive) {
            return res.status(403).json({ success: false, error: 'Company platform access is suspended' });
        }

        req.user = user;
        req.company = company;

        // Establish the selected branch as soon as authentication succeeds so
        // every protected route (not only routes using authorizeBranch) gets
        // the same tenant/branch scope.
        if (user.role === 'employer') {
            const requestedBranch = req.headers['x-branch-id'];
            if (requestedBranch && requestedBranch !== 'all') {
                const Branch = require('../models/Branch');
                const selected = await Branch.findOne({ _id: requestedBranch, company: user.company, isActive: true }).select('_id').lean();
                if (!selected) return res.status(403).json({ success: false, error: 'Branch not authorized' });
                req.branch = selected._id;
            } else req.branch = null;
        } else {
            const requestedBranch = req.headers['x-branch-id'];
            const managerBranches = [user.branch, ...(user.managedBranches || [])].filter(Boolean).map(String);
            if (requestedBranch && requestedBranch !== 'all' && user.activeRoles?.includes('manager')) {
                if (!managerBranches.includes(String(requestedBranch))) return res.status(403).json({ success: false, error: 'Branch not authorized for this manager' });
                req.branch = requestedBranch;
            } else req.branch = user.branch || null;
        }

        if (process.env.APP_MODE === 'local') {
            const localCompany = String(process.env.LOCAL_COMPANY_ID || '');
            const allowedBranches = String(process.env.LOCAL_ALLOWED_BRANCH_IDS || '').split(',').map(value => value.trim()).filter(Boolean);
            if (!localCompany || String(user.company) !== localCompany) return res.status(403).json({ success: false, error: 'This local server is not authorized for the company' });
            if (req.branch && allowedBranches.length && !allowedBranches.includes(String(req.branch))) return res.status(403).json({ success: false, error: 'This branch is not authorized on the local server' });
            const localDeviceId = String(req.headers['x-device-id'] || '').trim();
            if (!localDeviceId) return res.status(400).json({ success: false, error: 'Local server device ID is required' });
            const LocalServerDevice = require('../models/LocalServerDevice');
            const activationId = process.env.LOCAL_ACTIVATION_ID;
            const existingDevice = await LocalServerDevice.findOne({ activation: activationId, deviceId: localDeviceId });
            if (existingDevice?.blocked) return res.status(403).json({ success: false, error: 'This device has been blocked on the local server' });
            if (!existingDevice) {
                const since = new Date(Date.now() - 86400000);
                const connected = await LocalServerDevice.countDocuments({ activation: activationId, blocked: false, lastSeenAt: { $gte: since } });
                const maxDevices = Math.max(1, Number(process.env.LOCAL_MAX_DEVICES || 10));
                if (connected >= maxDevices) return res.status(429).json({ success: false, error: `Local server device limit reached (${maxDevices})`, code: 'LOCAL_DEVICE_LIMIT_REACHED' });
            }
            await LocalServerDevice.findOneAndUpdate({ activation: activationId, deviceId: localDeviceId }, { $set: { company: user.company, lastSeenAt: new Date(), lastSeenIp: req.ip, userAgent: String(req.headers['user-agent'] || '').slice(0, 500), lastUser: user._id }, $setOnInsert: { activation: activationId } }, { upsert: true, new: true });
        }

        // Enforce platform subscription access centrally for mutating company
        // operations. Subscription/payment/support/auth endpoints remain usable
        // so an employer can recover an account or complete payment.
        const mutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method);
        const subscriptionExempt = ['/api/auth', '/api/subscription', '/api/support', '/api/notifications'].some(prefix => (req.baseUrl || '').startsWith(prefix));
        if (mutating && !subscriptionExempt) {
            const Subscription = require('../models/Subscription');
            const subscription = await Subscription.findOne({ company: user.company }).select('status accessPolicy expiresAt trialEndsAt').lean();
            if (subscription && subscription.accessPolicy !== 'full') {
                return res.status(423).json({ success: false, error: 'This company subscription currently allows read-only access', code: 'SUBSCRIPTION_WRITE_BLOCKED' });
            }
        }
        if (user.role === 'employee') {
            const Policy = require('../models/CompanyPolicy');
            const requiredPolicies = await Policy.find({ company: user.company, active: true, requiresAcknowledgment: true, $or: [{ branch: null }, ...(user.branch ? [{ branch: user.branch }] : [])] }).select('version acknowledgments.employee acknowledgments.version');
            const pendingAcknowledgment = requiredPolicies.some(p => !p.acknowledgments.some(a => String(a.employee) === String(user._id) && a.version === p.version));
            const inPoliciesRoute = (req.baseUrl || '').startsWith('/api/policies');
            const canEnrollPasskey = (req.baseUrl || '').startsWith('/api/attendance') && /^\/passkeys\/register\/(options|verify)$/.test(req.path);
            if (pendingAcknowledgment && !inPoliciesRoute && !canEnrollPasskey) return res.status(428).json({ success: false, error: 'Read and acknowledge current company policies before using the system', requiresPolicyAcknowledgment: true });
            req.user.mustAcknowledgePolicies = pendingAcknowledgment;
        }
        // The oldest registered employer is treated as company owner for legacy
        // tenants. Other employers receive only explicitly delegated scopes.
        if (user.role === 'employer') {
            if (company) {
                if (!company.primaryEmployer) {
                    const owner = await User.findOne({ company: user.company, role: 'employer', isActive: true }).sort({ createdAt: 1, _id: 1 }).select('_id');
                    if (owner) { company.primaryEmployer = owner._id; await company.save(); }
                }
                if (company.primaryEmployer && String(company.primaryEmployer) !== String(user._id)) {
                    const route = `${req.baseUrl || ''}${req.path || ''}`;
                    const scopeMap = [
                        ['/api/company/employers', 'governance'], ['/api/company/governance', 'governance'],
                        ['/api/accounting', 'accounting'], ['/api/ai', 'analytics'], ['/api/audit', 'analytics'], ['/api/dashboard', 'analytics'], ['/api/reports', 'analytics'], ['/api/customers', 'analytics'],
                        ['/api/users', 'people'], ['/api/attendance', 'workforce'], ['/api/salary', 'workforce'],
                        ['/api/inventory', 'inventory'], ['/api/receipts', 'operations'], ['/api/withdrawals', 'operations'], ['/api/cashier', 'operations'], ['/api/pre-records', 'operations'],
                        ['/api/communication', 'communications'], ['/api/whatsapp', 'communications'],
                        ['/api/company', 'administration'], ['/api/branches', 'administration'], ['/api/warehouses', 'administration'], ['/api/stores', 'administration'], ['/api/devices', 'administration'], ['/api/policies', 'administration'], ['/api/end-of-day', 'analytics']
                    ];
                    const requiredScope = scopeMap.find(([prefix]) => route.startsWith(prefix))?.[1] || 'governance';
                    if (!user.employerPermissions?.includes(requiredScope)) {
                        logger.warn('[Auth] Co-employer scope denied', { userId: user._id, requiredScope, route });
                        return res.status(403).json({ success: false, error: `Primary employer has not granted ${requiredScope} access` });
                    }
                }
            }
        }
        next();
    } catch (err) {
        logger.error('[Auth] protect failed:', err.message);
        return res.status(401).json({ success: false, error: 'Not authorized' });
    }
};

// ============================================================
// authorize — role check (employer | employee)
// ============================================================
const authorize = (...roles) => {
    return (req, res, next) => {
        if (!req.user) {
            return res.status(401).json({ success: false, error: 'Not authenticated' });
        }
        if (!roles.includes(req.user.role)) {
            logger.warn('[Auth] Role denied', {
                userId: req.user._id,
                userRole: req.user.role,
                requiredRoles: roles,
                path: req.path
            });
            return res.status(403).json({
                success: false,
                error: `Role '${req.user.role}' not authorized for this action`
            });
        }
        next();
    };
};

// ============================================================
// authorizeFunction — employee function check
// Employer always passes. Employee must have at least one required function.
// ============================================================
const authorizeFunction = (...functions) => {
    return (req, res, next) => {
        if (!req.user) {
            return res.status(401).json({ success: false, error: 'Not authenticated' });
        }

        // Employer bypasses function checks
        if (req.user.role === 'employer') return next();

        // Employee must have one of the required active roles
        const activeRoles = req.user.activeRoles || [];
        const taskAliases = { stock: 'inventory.adjust', sales: 'receipts.create', accounting: 'accounting.view', cashier: 'accounting.create' };
        const hasFunction = functions.some(fn => activeRoles.includes(fn) || (fn === 'stock' && activeRoles.includes('main_stock')) || (taskAliases[fn] && req.user.delegatedPermissions?.some(p => p.key === taskAliases[fn] && p.enabled)));

        if (!hasFunction) {
            logger.warn('[Auth] Function denied', {
                userId: req.user._id,
                userFunctions: activeRoles,
                requiredFunctions: functions,
                path: req.path
            });
            return res.status(403).json({
                success: false,
                error: 'You do not have permission for this action'
            });
        }
        next();
    };
};

// Explicit employer delegation for a single task. Permissions are loaded from
// MongoDB by protect on every request, so revocation takes effect immediately.
const authorizeTask = (...requirements) => (req, res, next) => {
    if (!req.user) return res.status(401).json({ success: false, error: 'Not authenticated' });
    const granted = requirements.some(key => key.includes('.')
        ? req.user.delegatedPermissions?.some(p => p.key === key && p.enabled)
        : req.user.activeRoles?.includes(key) || (key === 'stock' && req.user.activeRoles?.includes('main_stock')));
    if (req.user.role === 'employer' || granted) return next();
    logger.warn('[Auth] Delegated task denied', { userId: req.user._id, requirements, path: req.path });
    return res.status(403).json({ success: false, error: 'Employer has not granted this task permission' });
};

// Stock entry and pre-record confirmation are restricted to the designated
// main stock employee. Employers retain company-owner access.
const authorizeMainStock = (req, res, next) => {
    if (!req.user) return res.status(401).json({ success: false, error: 'Not authenticated' });
    if (req.user.role === 'employer' || req.user.activeRoles?.includes('manager') || req.user.activeRoles?.includes('main_stock') || (req.user.activeRoles?.includes('stock') && req.user.isMainStock) || req.user.delegatedPermissions?.some(p => p.key === 'inventory.adjust' && p.enabled)) return next();
    logger.warn('[Auth] Main stock operation denied', { userId: req.user._id, path: req.path });
    return res.status(403).json({ success: false, error: 'Only Main Stock Personnel or the employer can perform this operation' });
};

// ============================================================
// authorizeBranch — branch context enforcement
// Employer can switch (X-Branch-Id header) or see all.
// Employee locked to own branch.
// ============================================================
const authorizeBranch = async (req, res, next) => {
    try {
        if (!req.user) {
            return res.status(401).json({ success: false, error: 'Not authenticated' });
        }

        // Employer: may specify branch or see all
        if (req.user.role === 'employer') {
            const requestedBranch = req.headers['x-branch-id'];
            if (requestedBranch && requestedBranch !== 'all') {
                if (process.env.APP_MODE === 'local') {
                    const allowedBranches = String(process.env.LOCAL_ALLOWED_BRANCH_IDS || '').split(',').map(value => value.trim()).filter(Boolean);
                    if (allowedBranches.length && !allowedBranches.includes(String(requestedBranch))) return res.status(403).json({ success: false, error: 'This branch is not authorized on the local server' });
                }
                // Verify branch belongs to company
                const Branch = require('../models/Branch');
                const branch = await Branch.findOne({
                    _id: requestedBranch,
                    company: req.user.company
                });
                if (!branch) {
                    return res.status(403).json({
                        success: false,
                        error: 'Branch not authorized'
                    });
                }
                req.branch = requestedBranch;
            } else {
                req.branch = null; // null = all branches
            }
            return next();
        }

        // Employee: locked to own branch, unless a manager selects one of the
        // additional branches assigned to them.
        if (!req.user.branch) {
            return res.status(403).json({
                success: false,
                error: 'User not assigned to any branch'
            });
        }
        if (req.user.activeRoles?.includes('manager')) {
            const requestedBranch = req.headers['x-branch-id'];
            const allowed = [req.user.branch, ...(req.user.managedBranches || [])].filter(Boolean).map(String);
            if (requestedBranch && requestedBranch !== 'all' && !allowed.includes(String(requestedBranch))) return res.status(403).json({ success: false, error: 'Branch not authorized for this manager' });
            req.branch = requestedBranch && requestedBranch !== 'all' ? requestedBranch : req.user.branch;
        } else req.branch = req.user.branch;
        next();
    } catch (err) {
        logger.error('[Auth] authorizeBranch failed:', err.message);
        return res.status(500).json({ success: false, error: 'Branch verification failed' });
    }
};

module.exports = { protect, requireRecentReauth, requireReportAccountingAccess, denySensitiveLocalEmployeeAccess, authorize, authorizeFunction, authorizeTask, authorizeMainStock, authorizeBranch };
