/**
 * Warehouse Routes — Employer only
 */
const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const { protect, authorize } = require('../../middleware/auth');
const warehouseService = require('../../services/warehouseService');
const Company = require('../../models/company');
const User = require('../../models/User');
const ManagementApproval = require('../../models/ManagementApproval');
const PlatformApproval = require('../../models/PlatformApproval');

router.use(protect);
const employerOrManager = async (req, res, next) => {
    if (req.user.role === 'employer') return next();
    const company = await Company.findById(req.user.company).select('settings.managerAccess').lean();
    return req.user.activeRoles?.includes('manager') && company?.settings?.managerAccess?.warehouses
        ? next() : res.status(403).json({ success: false, error: 'Employer has not enabled the Warehouse page for managers' });
};

const validate = (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
        return res.status(400).json({ success: false, error: errors.array()[0].msg, fields: errors.array() });
    }
    next();
};

router.get('/', employerOrManager, async (req, res, next) => {
    try {
        const result = await warehouseService.listWarehouses(req);
        res.json({ success: true, ...result });
    } catch (err) {
        if (err.status) return res.status(err.status).json({ success: false, error: err.message });
        next(err);
    }
});

router.get('/:id/assignment-candidates', employerOrManager, async (req, res, next) => {
    try {
        const warehouse = await require('../../models/Warehouse').findOne({
            _id: req.params.id,
            company: req.user.company,
            isActive: true,
            ...(req.user.role === 'employer' ? {} : { branch: req.user.branch })
        }).select('_id branch').lean();
        if (!warehouse) return res.status(404).json({ success: false, error: 'Warehouse not found in your permitted scope' });
        const users = await User.find({
            company: req.user.company,
            branch: warehouse.branch,
            role: 'employee',
            isActive: true,
            activeRoles: { $in: ['manager', 'stock', 'main_stock'] }
        }).select('_id firstName lastName employeeId activeRoles').sort({ firstName: 1, lastName: 1 }).lean();
        res.json({ success: true, users });
    } catch (err) { next(err); }
});

router.get('/:id', employerOrManager, async (req, res, next) => {
    try {
        const warehouse = await warehouseService.getWarehouse(req, req.params.id);
        res.json({ success: true, warehouse });
    } catch (err) {
        if (err.status) return res.status(err.status).json({ success: false, error: err.message });
        next(err);
    }
});

router.post('/', authorize('employer'), [
    body('name').trim().notEmpty().withMessage('Name required'),
    body('code').optional().trim(),
    body('branchId').notEmpty().withMessage('Branch required'),
    body('isCentral').optional().isBoolean(),
    body('servedBranchIds').optional().isArray(),
    body('servedBranchIds.*').optional().isMongoId()
], validate, async (req, res, next) => {
    try {
        const warehouse = await warehouseService.createWarehouse(req, req.body);
        res.status(201).json({ success: true, warehouse });
    } catch (err) {
        if (err.status) return res.status(err.status).json({ success: false, error: err.message });
        next(err);
    }
});

router.put('/:id', authorize('employer'), async (req, res, next) => {
    try {
        const warehouse = await warehouseService.updateWarehouse(req, req.params.id, req.body);
        res.json({ success: true, warehouse });
    } catch (err) {
        if (err.status) return res.status(err.status).json({ success: false, error: err.message });
        next(err);
    }
});

router.put('/:id/deactivate', authorize('employer'), [body('reason').trim().isLength({ min: 5, max: 1000 }).withMessage('A deactivation reason of at least 5 characters is required')], validate, async (req, res, next) => {
    try { res.json({ success: true, warehouse: await warehouseService.deactivateWarehouse(req, req.params.id, req.body.reason) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.put('/:id/reactivate', authorize('employer'), async (req, res, next) => {
    try { res.json({ success: true, warehouse: await warehouseService.reactivateWarehouse(req, req.params.id, req.body.reason) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.put('/:id/manager-assignment', async (req, res, next) => {
    try {
        if (!req.body.managerId) return res.status(400).json({ success: false, error: 'managerId is required' });
        const warehouse = await require('../../models/Warehouse').findOne({ _id: req.params.id, company: req.user.company, isActive: true });
        const target = await User.findOne({ _id: req.body.managerId, company: req.user.company, role: 'employee', isActive: true });
        if (!warehouse || !target) return res.status(404).json({ success: false, error: 'Warehouse or employee not found' });
        if (req.user.role !== 'employer') {
            if (!req.user.activeRoles?.includes('manager') || String(warehouse.branch) !== String(req.user.branch)) return res.status(403).json({ success: false, error: 'You can only assign warehouses in your branch' });
            const approval = await ManagementApproval.create({ company: req.user.company, branch: warehouse.branch, type: 'warehouse_manager_assignment', targetUser: target._id, requestedBy: req.user._id, payload: { warehouseId: warehouse._id, managerId: target._id } });
            return res.status(202).json({ success: true, pendingApproval: true, approval, message: 'Warehouse responsibility submitted for employer approval.' });
        }
        res.json({ success: true, warehouse: await warehouseService.assignManager(req, req.params.id, req.body.managerId) });
    } catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.delete('/:id', authorize('employer'), [body('reason').trim().isLength({ min: 5, max: 1000 }).withMessage('A deletion reason of at least 5 characters is required')], validate, async (req, res, next) => {
    try {
        const Warehouse = require('../../models/Warehouse');
        const warehouse = await Warehouse.findOne({ _id: req.params.id, company: req.user.company, isDeleted: { $ne: true } }).select('_id name branch isActive');
        if (!warehouse) return res.status(404).json({ success: false, error: 'Active warehouse not found' });
        const existing = await PlatformApproval.findOne({ company: req.user.company, requestType: 'warehouse_deletion', targetId: warehouse._id, status: 'pending' });
        if (existing) return res.status(202).json({ success: true, pendingApproval: true, approval: existing, message: 'Warehouse deactivation is already awaiting Super Admin approval.' });
        const approval = await PlatformApproval.create({ company: req.user.company, requestedBy: req.user._id, requestType: 'warehouse_deletion', targetId: warehouse._id, targetType: 'Warehouse', requestReason: String(req.body.reason).trim() });
        res.status(202).json({ success: true, pendingApproval: true, approval, message: 'Warehouse deletion submitted for Super Admin approval.' });
    } catch (err) {
        if (err.status) return res.status(err.status).json({ success: false, error: err.message });
        next(err);
    }
});

router.post('/:id/restore-request', authorize('employer'), [body('reason').trim().isLength({ min: 5, max: 1000 }).withMessage('A restoration reason of at least 5 characters is required')], validate, async (req, res, next) => {
    try {
        const Warehouse = require('../../models/Warehouse');
        const warehouse = await Warehouse.findOne({ _id: req.params.id, company: req.user.company, isDeleted: true }).select('_id name');
        if (!warehouse) return res.status(404).json({ success: false, error: 'Deleted warehouse not found' });
        const existing = await PlatformApproval.findOne({ company: req.user.company, requestType: 'warehouse_restore', targetId: warehouse._id, status: 'pending' });
        if (existing) return res.status(202).json({ success: true, pendingApproval: true, approval: existing, message: 'Warehouse restoration is already awaiting Super Admin approval.' });
        const approval = await PlatformApproval.create({ company: req.user.company, requestedBy: req.user._id, requestType: 'warehouse_restore', targetId: warehouse._id, targetType: 'Warehouse', requestReason: String(req.body.reason).trim() });
        res.status(202).json({ success: true, pendingApproval: true, approval, message: 'Warehouse restoration submitted for Super Admin approval.' });
    } catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

module.exports = router;
