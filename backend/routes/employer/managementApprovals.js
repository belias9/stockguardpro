const express = require('express');
const router = express.Router();
const { protect } = require('../../middleware/auth');
const ManagementApproval = require('../../models/ManagementApproval');
const User = require('../../models/User');

router.use(protect);

router.get('/', async (req, res, next) => {
    try {
        if (req.user.role !== 'employer' && !req.user.activeRoles?.includes('manager')) return res.status(403).json({ success: false, error: 'Manager or employer access required' });
        const status = String(req.query.status || 'pending');
        if (!['pending', 'approved', 'rejected', 'all'].includes(status)) return res.status(400).json({ success: false, error: 'Status must be pending, approved, rejected, or all' });
        const query = { company: req.user.company, ...(status === 'all' ? {} : { status }) };
        if (req.user.role !== 'employer') query.branch = req.user.branch;
        else if (req.branch) query.branch = req.branch;
        if (req.query.startDate || req.query.endDate) {
            query.createdAt = {};
            if (req.query.startDate) query.createdAt.$gte = new Date(req.query.startDate);
            if (req.query.endDate) query.createdAt.$lte = new Date(req.query.endDate);
            if (Object.values(query.createdAt).some(date => Number.isNaN(date.getTime()))) return res.status(400).json({ success: false, error: 'Invalid approval date range' });
        }
        const approvals = await ManagementApproval.find(query)
            .populate('targetUser', 'firstName lastName employeeId activeRoles')
            .populate('requestedBy', 'firstName lastName employeeId')
            .populate('decisionBy', 'firstName lastName employeeId')
            .sort({ createdAt: -1 }).limit(500).lean();
        res.json({ success: true, approvals, total: approvals.length, status });
    } catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message, code: err.code }); next(err); }
});

router.put('/:id/decision', async (req, res, next) => {
    try {
        const approval = await ManagementApproval.findOne({ _id: req.params.id, company: req.user.company, status: 'pending', ...(req.user.role === 'employer' ? (req.branch ? { branch: req.branch } : {}) : { branch: req.user.branch }) });
        if (!approval) return res.status(404).json({ success: false, error: 'Pending management request not found' });
        const decision = req.body.decision;
        if (!['approve', 'reject'].includes(decision)) return res.status(400).json({ success: false, error: 'Decision must be approve or reject' });
        if (req.user.role !== 'employer' && approval.requestedBy && String(approval.requestedBy) === String(req.user._id)) return res.status(403).json({ success: false, error: 'You cannot approve your own request' });
        if (req.user.role !== 'employer' && approval.type === 'stock_adjustment') {
            const requester = await User.findById(approval.requestedBy).select('activeRoles');
            if (requester?.activeRoles?.includes('manager')) return res.status(403).json({ success: false, error: 'Only an employer can approve a manager stock adjustment' });
        }
        if (req.user.role !== 'employer' && approval.type === 'receipt_edit') {
            const requester = await User.findById(approval.requestedBy).select('activeRoles');
            if (requester?.activeRoles?.includes('manager')) return res.status(403).json({ success: false, error: 'Only an employer can approve a manager receipt edit' });
        }
        if (decision === 'approve' && approval.type === 'receipt_edit') {
            const Receipt = require('../../models/Receipt');
            const receipt = await Receipt.findOne({ _id: approval.payload.receiptId, company: req.user.company, branch: approval.branch });
            if (!receipt) return res.status(404).json({ success: false, error: 'Receipt no longer exists' });
            const changes = approval.payload.changes || {};
            if (changes.customer) receipt.customer = { name: String(changes.customer.name || 'Walk-in Customer').trim().slice(0, 160), phone: String(changes.customer.phone || '').trim().slice(0, 40), email: String(changes.customer.email || '').trim().slice(0, 160) };
            if (changes.paymentMethod) receipt.paymentMethod = changes.paymentMethod;
            await receipt.save();
        } else if (decision === 'approve') {
            const user = await User.findOne({ _id: approval.targetUser, company: req.user.company, role: 'employee' });
            if (!user) return res.status(404).json({ success: false, error: 'Target employee not found' });
            if (approval.type === 'branch_assignment') user.branch = approval.payload.branchId;
            if (approval.type === 'warehouse_assignment') user.assignedWarehouses = approval.payload.warehouseIds || [];
            if (approval.type === 'branch_manager_assignment') {
                const Branch = require('../../models/Branch');
                const branch = await Branch.findOne({ _id: approval.payload.branchId, company: req.user.company, isActive: true });
                if (!branch) return res.status(404).json({ success: false, error: 'Branch no longer exists' });
                if (!user.activeRoles?.includes('manager')) return res.status(400).json({ success: false, error: 'Target employee is not a manager' });
                branch.manager = user._id; user.branch = branch._id; await branch.save();
            }
            if (approval.type === 'warehouse_manager_assignment') {
                const Warehouse = require('../../models/Warehouse');
                const warehouse = await Warehouse.findOne({ _id: approval.payload.warehouseId, company: req.user.company, isActive: true });
                if (!warehouse) return res.status(404).json({ success: false, error: 'Warehouse no longer exists' });
                if (!user.activeRoles?.some(role => ['manager', 'stock', 'main_stock'].includes(role)) || String(user.branch) !== String(warehouse.branch)) return res.status(400).json({ success: false, error: 'Target employee cannot control this warehouse' });
                warehouse.manager = user._id;
                if (!user.assignedWarehouses.some(id => String(id) === String(warehouse._id))) user.assignedWarehouses.push(warehouse._id);
                await warehouse.save();
            }
            if (approval.type === 'role_assignment') { user.roles = approval.payload.roles || user.roles; user.activeRoles = approval.payload.activeRoles || user.roles; }
            if (approval.type === 'task_permission') user.delegatedPermissions = (approval.payload.permissions || []).map(p => ({ ...p, enabled: true, grantedBy: req.user._id, grantedAt: new Date() }));
            await user.save();
            if (approval.type === 'stock_adjustment') {
                const Inventory = require('../../models/Inventory');
                const item = await Inventory.findOne({ _id: approval.payload.inventoryId, company: req.user.company, branch: approval.branch, isActive: true });
                if (!item) return res.status(404).json({ success: false, error: 'Stock item no longer exists' });
                item.recordMovement({ type: approval.payload.type || 'adjustment', quantity: Number(approval.payload.adjustment), reason: String(approval.payload.reason), reference: approval.payload.reference || null, performedBy: approval.requestedBy, performedByName: `${approval.requestedBy?.firstName || ''} ${approval.requestedBy?.lastName || ''}`.trim() || 'Approved stock adjustment' });
                await item.save();
            }
        }
        approval.status = decision === 'approve' ? 'approved' : 'rejected';
        approval.decisionBy = req.user._id; approval.decisionAt = new Date(); approval.reason = String(req.body.reason || '').slice(0, 500);
        await approval.save();
        res.json({ success: true, approval });
    } catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message, code: err.code }); next(err); }
});

module.exports = router;
