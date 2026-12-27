/**
 * Branch Service
 * Employer-only management of branches.
 */
const Branch = require('../models/Branch');
const Warehouse = require('../models/Warehouse');
const User = require('../models/User');
const auditHelper = require('../utils/auditHelper');
const { nextNamedCode } = require('./sequenceService');
const { assertPlanLimit } = require('./subscriptionFeatureService');

async function listBranches(req) {
    const { page = 1, limit = 50, isActive } = req.query;
    const skip = (parseInt(page) - 1) * parseInt(limit);

    const query = { company: req.user.company };
    query.isDeleted = req.query.isDeleted === 'true' ? true : { $ne: true };
    if (req.user.role !== 'employer') query._id = { $in: [req.user.branch, ...(req.user.managedBranches || [])].filter(Boolean) };
    if (isActive !== undefined) query.isActive = isActive === 'true';

    const branches = await Branch.find(query)
        .populate('manager', 'firstName lastName email')
        .sort({ name: 1, code: 1 })
        .skip(skip)
        .limit(parseInt(limit));

    const total = await Branch.countDocuments(query);

    return {
        branches,
        total,
        page: parseInt(page),
        pages: Math.ceil(total / parseInt(limit))
    };
}

async function getBranch(req, id) {
    const branch = await Branch.findOne({ _id: id, company: req.user.company, isDeleted: { $ne: true }, ...(req.user.role !== 'employer' ? { _id: { $in: [req.user.branch, ...(req.user.managedBranches || [])].filter(Boolean) } } : {}) })
        .populate('manager', 'firstName lastName email');

    if (!branch) throw { status: 404, message: 'Branch not found' };

    // Also get warehouse count
    const warehouseCount = await Warehouse.countDocuments({
        isActive: true, $or: [{ branch: branch._id }, { isCentral: true, servedBranches: branch._id }]
    });

    return { ...branch.toObject(), warehouseCount };
}

async function createBranch(req, data) {
    await assertPlanLimit(req.user.company, 'branches');
    const { name, type, address, phone, managerId } = data;
    const code = String(data.code || '').trim().toUpperCase() || await nextNamedCode(Branch, 'code', req.user.company, 'branch', name, 'BRN');

    // Check unique code in company
    const existing = await Branch.findOne({
        company: req.user.company,
        code: code.toUpperCase()
    });
    if (existing) throw { status: 400, message: `Branch code '${code}' already exists` };

    // Validate manager if provided
    if (managerId) {
        const manager = await User.findOne({
            _id: managerId,
            company: req.user.company,
            isActive: true
        });
        if (!manager) throw { status: 400, message: 'Manager not found' };
    }

    const branch = await Branch.create({
        company: req.user.company,
        name,
        code: code.toUpperCase(),
        type,
        address: address || {},
        phone: phone || '',
        manager: managerId || null,
        createdBy: req.user._id
    });

    await auditHelper.log(req, {
        action: 'BRANCH_CREATE',
        entityType: 'Branch',
        entityId: branch._id,
        entityName: branch.name,
        changes: { after: { name, code, type } }
    });

    return branch;
}

async function updateBranch(req, id, data) {
    const branch = await Branch.findOne({ _id: id, company: req.user.company });
    if (!branch) throw { status: 404, message: 'Branch not found' };

    const before = {
        name: branch.name,
        code: branch.code,
        type: branch.type,
        isActive: branch.isActive
    };

    // Code change — check uniqueness
    if (data.code && data.code.toUpperCase() !== branch.code) {
        const existing = await Branch.findOne({
            company: req.user.company,
            code: data.code.toUpperCase(),
            _id: { $ne: id }
        });
        if (existing) throw { status: 400, message: 'Branch code already in use' };
        branch.code = data.code.toUpperCase();
    }

    if (data.name !== undefined) branch.name = data.name;
    if (data.type !== undefined) branch.type = data.type;
    if (data.address !== undefined) branch.address = data.address;
    if (data.phone !== undefined) branch.phone = data.phone;
    if (data.managerId !== undefined) {
        if (data.managerId) {
            const manager = await User.findOne({
                _id: data.managerId,
                company: req.user.company,
                isActive: true
            });
            if (!manager) throw { status: 400, message: 'Manager not found' };
            branch.manager = data.managerId;
        } else {
            branch.manager = null;
        }
    }
    if (data.isActive !== undefined) branch.isActive = data.isActive;

    await branch.save();

    await auditHelper.log(req, {
        action: 'BRANCH_UPDATE',
        entityType: 'Branch',
        entityId: branch._id,
        entityName: branch.name,
        changes: { before, after: data }
    });

    return branch;
}

async function deactivateBranch(req, id, reason) {
    const branch = await Branch.findOne({ _id: id, company: req.user.company, isDeleted: { $ne: true } });
    if (!branch) throw { status: 404, message: 'Branch not found' };
    branch.isActive = false;
    branch.deactivatedAt = new Date();
    branch.deactivatedBy = req.user._id;
    branch.deactivationReason = String(reason || '').trim();
    await branch.save();
    await Warehouse.updateMany(
        { company: req.user.company, branch: branch._id, isDeleted: { $ne: true } },
        { $set: { isActive: false, deactivatedAt: new Date(), deactivatedBy: req.user._id, deactivationReason: `Branch deactivated: ${branch.deactivationReason}` } }
    );

    await auditHelper.log(req, {
        action: 'BRANCH_UPDATE',
        entityType: 'Branch',
        entityId: branch._id,
        entityName: branch.name,
        severity: 'warning',
        changes: { reason: branch.deactivationReason, isActive: false }
    });

    return branch;
}

async function reactivateBranch(req, id, reason = '') {
    const branch = await Branch.findOne({ _id: id, company: req.user.company, isDeleted: { $ne: true } });
    if (!branch) throw { status: 404, message: 'Branch not found' };
    branch.isActive = true;
    branch.deactivatedAt = null;
    branch.deactivatedBy = null;
    branch.deactivationReason = '';
    await branch.save();
    // Restore only warehouses this branch deactivation cascaded. Warehouses
    // that were independently inactive before the branch pause stay inactive.
    await Warehouse.updateMany(
        { company: req.user.company, branch: branch._id, isDeleted: { $ne: true }, isActive: false, deactivationReason: { $regex: '^Branch deactivated:' } },
        { $set: { isActive: true, deactivatedAt: null, deactivatedBy: null, deactivationReason: '' } }
    );
    await auditHelper.log(req, { action: 'BRANCH_REACTIVATE', entityType: 'Branch', entityId: branch._id, entityName: branch.name, changes: { reason: String(reason || '').trim(), isActive: true } });
    return branch;
}

async function assignManager(req, id, managerId) {
    const branch = await Branch.findOne({ _id: id, company: req.user.company, isActive: true });
    if (!branch) throw { status: 404, message: 'Branch not found' };
    const manager = await User.findOne({ _id: managerId, company: req.user.company, role: 'employee', isActive: true, activeRoles: 'manager' });
    if (!manager) throw { status: 400, message: 'Choose an active employee with the Manager function' };
    branch.manager = manager._id;
    // Keep the original home branch. A manager can supervise up to two
    // branches without silently moving their employee identity.
    const managed = new Set((manager.managedBranches || []).map(value => String(value)));
    if (!managed.has(String(branch._id)) && String(manager.branch) !== String(branch._id) && managed.size >= 1) {
        throw { status: 400, message: 'A manager can manage at most two branches' };
    }
    if (String(manager.branch) !== String(branch._id)) manager.managedBranches = [...new Set([...(manager.managedBranches || []), branch._id])];
    await Promise.all([branch.save(), manager.save()]);
    await auditHelper.log(req, { action: 'BRANCH_MANAGER_ASSIGN', entityType: 'Branch', entityId: branch._id, entityName: branch.name, changes: { managerId: manager._id } });
    return branch.populate('manager', 'firstName lastName email employeeId activeRoles');
}

module.exports = { listBranches, getBranch, createBranch, updateBranch, deactivateBranch, reactivateBranch, assignManager };
