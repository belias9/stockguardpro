/**
 * Branch Routes — Employer only
 */
const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const { protect, authorize } = require('../../middleware/auth');
const branchService = require('../../services/branchService');
const PlatformApproval = require('../../models/PlatformApproval');

router.use(protect);
const employerOrManager = (req, res, next) => req.user.role === 'employer' ? next() : res.status(403).json({ success: false, error: 'Branch administration is employer-only' });

const validate = (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
        return res.status(400).json({ success: false, error: errors.array()[0].msg, fields: errors.array() });
    }
    next();
};

// GET /api/branches
router.get('/', employerOrManager, async (req, res, next) => {
    try {
        const result = await branchService.listBranches(req);
        res.json({ success: true, ...result });
    } catch (err) {
        if (err.status) return res.status(err.status).json({ success: false, error: err.message });
        next(err);
    }
});

// GET /api/branches/:id
router.get('/:id', employerOrManager, async (req, res, next) => {
    try {
        const branch = await branchService.getBranch(req, req.params.id);
        res.json({ success: true, branch });
    } catch (err) {
        if (err.status) return res.status(err.status).json({ success: false, error: err.message });
        next(err);
    }
});

// POST /api/branches
router.post('/', authorize('employer'), [
    body('name').trim().notEmpty().withMessage('Name required'),
    body('code').optional().trim(),
    body('type').isIn(['store', 'warehouse', 'office', 'mixed']).withMessage('Invalid type'),
    body('address.city').notEmpty().withMessage('City required')
], validate, async (req, res, next) => {
    try {
        const branch = await branchService.createBranch(req, req.body);
        res.status(201).json({ success: true, branch });
    } catch (err) {
        if (err.status) return res.status(err.status).json({ success: false, error: err.message });
        next(err);
    }
});

// PUT /api/branches/:id
router.put('/:id', authorize('employer'), async (req, res, next) => {
    try {
        const branch = await branchService.updateBranch(req, req.params.id, req.body);
        res.json({ success: true, branch });
    } catch (err) {
        if (err.status) return res.status(err.status).json({ success: false, error: err.message });
        next(err);
    }
});

router.put('/:id/manager-assignment', authorize('employer'), [body('managerId').notEmpty().isMongoId()], validate, async (req, res, next) => {
    try { res.json({ success: true, branch: await branchService.assignManager(req, req.params.id, req.body.managerId) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

// DELETE /api/branches/:id (soft delete)
router.delete('/:id', authorize('employer'), async (req, res, next) => {
    try {
        const Branch = require('../../models/Branch');
        const branch = await Branch.findOne({ _id: req.params.id, company: req.user.company, isActive: true }).select('_id name');
        if (!branch) return res.status(404).json({ success: false, error: 'Active branch not found' });
        const existing = await PlatformApproval.findOne({ company: req.user.company, requestType: 'branch_deactivation', targetId: branch._id, status: 'pending' });
        if (existing) return res.status(202).json({ success: true, pendingApproval: true, approval: existing, message: 'Branch deactivation is already awaiting Super Admin approval.' });
        const approval = await PlatformApproval.create({ company: req.user.company, requestedBy: req.user._id, requestType: 'branch_deactivation', targetId: branch._id, targetType: 'Branch' });
        res.status(202).json({ success: true, pendingApproval: true, approval, message: 'Branch deactivation submitted for Super Admin approval.' });
    } catch (err) {
        if (err.status) return res.status(err.status).json({ success: false, error: err.message });
        next(err);
    }
});

module.exports = router;
