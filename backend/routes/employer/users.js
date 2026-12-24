/**
 * User Routes — Employer only
 */
const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const { protect, authorize } = require('../../middleware/auth');
const userService = require('../../services/userService');
const Company = require('../../models/company');
const ManagementApproval = require('../../models/ManagementApproval');

async function queueManagerApproval(req, type, targetUser, payload) {
    return ManagementApproval.create({ company: req.user.company, branch: req.user.branch || targetUser.branch, type, targetUser: targetUser._id, requestedBy: req.user._id, payload });
}

router.use(protect);
router.use((req, res, next) => {
    if (req.user.role === 'employer' || req.user.activeRoles?.includes('manager')) return next();
    return res.status(403).json({ success: false, error: 'Employer or branch manager access required' });
});

async function requireManagerAccess(req, res, next) {
    if (req.user.role === 'employer') return next();
    const company = await Company.findById(req.user.company).select('settings.managerAccess').lean();
    const path = req.path;
    const allowed = path.endsWith('/permissions') ? company?.settings?.managerAccess?.taskPermissions :
        path.endsWith('/warehouse-assignment') ? company?.settings?.managerAccess?.warehouses :
        path.endsWith('/branch-assignment') || path === '/' || path === '' ? company?.settings?.managerAccess?.users :
        company?.settings?.managerAccess?.users;
    if (!allowed) return res.status(403).json({ success: false, error: 'Employer has not enabled this manager page' });
    next();
}

const validate = (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
        return res.status(400).json({ success: false, error: errors.array()[0].msg, fields: errors.array() });
    }
    next();
};

router.get('/', async (req, res, next) => {
    try { await requireManagerAccess(req, res, () => {}); if (res.headersSent) return; res.json({ success: true, ...(await userService.listUsers(req)) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.get('/role-limits', authorize('employer'), async (req, res, next) => {
    try {
        const limits = await userService.getRoleLimits(req.user.company);
        const User = require('../../models/User');
        const counts = {};
        for (const role of userService.ROLE_KEYS) counts[role] = await User.countDocuments({ company: req.user.company, role: 'employee', isActive: true, accountClosed: { $ne: true }, roles: role });
        res.json({ success: true, limits, counts });
    } catch (err) { next(err); }
});

router.put('/role-limits', authorize('employer'), async (req, res, next) => {
    try {
        const limits = await userService.updateRoleLimits(req, req.body?.roleLimits || req.body);
        await require('../../utils/auditHelper').log(req, { action: 'ROLE_LIMITS_UPDATE', entityType: 'Company', entityId: req.user.company, entityName: 'Company role limits', changes: { after: limits } });
        res.json({ success: true, limits });
    } catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message, code: err.code }); next(err); }
});

router.get('/:id', async (req, res, next) => {
    try { res.json({ success: true, user: await userService.getUser(req, req.params.id) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

// Only employers can grant or revoke task permissions.
router.put('/:id/permissions', async (req, res, next) => {
    try {
        if (req.user.role !== 'employer') { const company = await Company.findById(req.user.company).select('settings.managerAccess').lean(); if (!company?.settings?.managerAccess?.taskPermissions) return res.status(403).json({ success: false, error: 'Employer has not enabled task permissions for managers' }); }
        const allowed = ['accounting.view', 'accounting.company_view', 'accounting.loans_view', 'accounting.create', 'accounting.approve', 'payroll.manage', 'inventory.adjust', 'receipts.create', 'withdrawals.approve'];
        const permissions = req.body.permissions;
        if (!Array.isArray(permissions) || permissions.some(p => !p || !allowed.includes(p.key))) {
            return res.status(400).json({ success: false, error: 'Invalid permission list' });
        }
        const User = require('../../models/User');
        const target = await User.findOne({ _id: req.params.id, company: req.user.company, role: 'employee', activeRoles: { $nin: ['manager'] }, ...(req.branch ? { branch: req.branch } : {}) });
        if (!target) return res.status(404).json({ success: false, error: 'Employee not found' });
        if (req.user.role !== 'employer' && String(target.branch) !== String(req.user.branch)) return res.status(403).json({ success: false, error: 'Managers can only assign tasks within their branch' });
        const normalized = [...permissions];
        if (normalized.some(p => ['accounting.company_view', 'accounting.loans_view', 'accounting.create', 'accounting.approve'].includes(p.key)) && !normalized.some(p => p.key === 'accounting.view')) normalized.push({ key: 'accounting.view' });
        if (req.user.role !== 'employer') {
            const approval = await queueManagerApproval(req, 'task_permission', target, { permissions: normalized });
            return res.status(202).json({ success: true, pendingApproval: true, approval, message: 'Task permissions were submitted for employer approval.' });
        }
        target.delegatedPermissions = normalized.map(p => ({
            key: p.key, enabled: true, requiresApproval: !!p.requiresApproval,
            grantedBy: req.user._id, grantedAt: new Date()
        }));
        await target.save();
        await require('../../utils/auditHelper').log(req, { action: 'USER_PERMISSIONS_UPDATE', entityType: 'User', entityId: target._id, entityName: target.fullName, changes: { after: { permissions: target.delegatedPermissions.map(p => p.key) } } });
        res.json({ success: true, user: target.toPublicJSON() });
    } catch (err) { next(err); }
});

router.put('/:id/branch-assignment', async (req, res, next) => {
    try {
        if (!req.body.branchId) return res.status(400).json({ success: false, error: 'Branch is required' });
        if (req.user.role !== 'employer') {
            const target = await require('../../models/User').findOne({ _id: req.params.id, company: req.user.company, role: 'employee', activeRoles: { $nin: ['manager'] } });
            if (!target) return res.status(404).json({ success: false, error: 'Employee not found' });
            const approval = await queueManagerApproval(req, 'branch_assignment', target, { branchId: req.body.branchId });
            return res.status(202).json({ success: true, pendingApproval: true, approval, message: 'Branch assignment submitted for employer approval.' });
        }
        res.json({ success: true, user: await userService.assignBranch(req, req.params.id, req.body.branchId) });
    } catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.put('/:id/warehouse-assignment', async (req, res, next) => {
    try {
        if (!Array.isArray(req.body.warehouseIds)) return res.status(400).json({ success: false, error: 'warehouseIds must be an array' });
        if (req.user.role !== 'employer') {
            const target = await require('../../models/User').findOne({ _id: req.params.id, company: req.user.company, role: 'employee', activeRoles: { $nin: ['manager'] } });
            if (!target) return res.status(404).json({ success: false, error: 'Employee not found' });
            const approval = await queueManagerApproval(req, 'warehouse_assignment', target, { warehouseIds: req.body.warehouseIds });
            return res.status(202).json({ success: true, pendingApproval: true, approval, message: 'Warehouse assignment submitted for employer approval.' });
        }
        res.json({ success: true, user: await userService.assignWarehouses(req, req.params.id, req.body.warehouseIds) });
    } catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.post('/', authorize('employer'), [
    body('firstName').trim().notEmpty().withMessage('First name required'),
    body('lastName').trim().notEmpty().withMessage('Last name required'),
    body('email').isEmail().normalizeEmail().withMessage('Valid email required'),
    body('phone').notEmpty().withMessage('Phone required'),
    body('password').isLength({ min: 8 }).withMessage('Password min 8 chars'),
    body('role').isIn(['employer', 'employee']).withMessage('Invalid role')
], validate, async (req, res, next) => {
    try { res.status(201).json({ success: true, user: await userService.createUser(req, req.body) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.put('/:id', async (req, res, next) => {
    try {
        if (req.user.role !== 'employer' && (req.body.roles !== undefined || req.body.activeRoles !== undefined || req.body.warehouseIds !== undefined)) {
            const target = await require('../../models/User').findOne({ _id: req.params.id, company: req.user.company, role: 'employee', activeRoles: { $nin: ['manager'] } });
            if (!target) return res.status(404).json({ success: false, error: 'Employee not found' });
            const approval = await queueManagerApproval(req, req.body.warehouseIds !== undefined ? 'warehouse_assignment' : 'role_assignment', target, req.body.warehouseIds !== undefined ? { warehouseIds: req.body.warehouseIds } : { roles: req.body.roles, activeRoles: req.body.activeRoles });
            return res.status(202).json({ success: true, pendingApproval: true, approval, message: 'Change submitted for employer approval.' });
        }
        res.json({ success: true, user: await userService.updateUser(req, req.params.id, req.body) });
    }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.put('/:id/close-account', authorize('employer'), [
    body('reason').notEmpty().withMessage('Reason required')
], validate, async (req, res, next) => {
    try { res.json({ success: true, user: await userService.closeAccount(req, req.params.id, req.body.reason) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.put('/:id/reopen-account', authorize('employer'), async (req, res, next) => {
    try { res.json({ success: true, user: await userService.reopenAccount(req, req.params.id) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.delete('/:id', authorize('employer'), async (req, res, next) => {
    try { res.json({ success: true, user: await userService.deactivateUser(req, req.params.id) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.post('/:id/reset-password', authorize('employer'), [
    body('newPassword').isLength({ min: 8 }).withMessage('Password min 8 chars')
], validate, async (req, res, next) => {
    try { res.json({ success: true, ...(await userService.resetPassword(req, req.params.id, req.body.newPassword)) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

module.exports = router;
