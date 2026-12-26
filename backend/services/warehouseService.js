/**
 * Warehouse Service
 * Employer-only management of warehouses under branches.
 */
const Warehouse = require('../models/Warehouse');
const Branch = require('../models/Branch');
const Inventory = require('../models/Inventory');
const auditHelper = require('../utils/auditHelper');
const User = require('../models/User');
const { nextNamedCode } = require('./sequenceService');
const { assertPlanLimit } = require('./subscriptionFeatureService');

function warehouseServesBranch(warehouse, branchId) {
    return String(warehouse?.branch?._id || warehouse?.branch) === String(branchId) ||
        (!!warehouse?.isCentral && (warehouse.servedBranches || []).some(id => String(id?._id || id) === String(branchId)));
}

async function validateServedBranches(company, primaryBranch, isCentral, branchIds = []) {
    if (!isCentral) return [];
    if (!Array.isArray(branchIds)) throw Object.assign(new Error('Select the branches served by this central warehouse'), { status: 400 });
    const ids = [...new Set(branchIds.map(String).filter(id => id && id !== String(primaryBranch)))];
    if (!ids.length) throw Object.assign(new Error('A central warehouse must serve at least one additional branch'), { status: 400 });
    const branches = await Branch.find({ _id: { $in: ids }, company, isActive: true }).select('_id').lean();
    if (branches.length !== ids.length) throw Object.assign(new Error('Every served branch must be active and belong to this company'), { status: 400 });
    return ids;
}

async function listWarehouses(req) {
    const { branchId, page = 1, limit = 50, isActive } = req.query;
    const skip = (parseInt(page) - 1) * parseInt(limit);

    const query = { company: req.user.company };
    if (isActive === undefined) query.isDeleted = req.query.isDeleted === 'true';
    else if (req.query.isDeleted !== undefined) query.isDeleted = req.query.isDeleted === 'true';
    let scopedBranch = null;
    if (req.user.role !== 'employer') scopedBranch = req.user.branch;
    else scopedBranch = req.branch || branchId || null;
    if (req.user.role !== 'employer' && branchId && String(branchId) !== String(req.user.branch)) throw { status: 403, message: 'Managers can only view warehouses in their own branch' };
    if (scopedBranch) query.$or = [{ branch: scopedBranch }, { isCentral: true, servedBranches: scopedBranch }];
    if (isActive !== undefined) query.isActive = isActive === 'true';

    const warehouses = await Warehouse.find(query)
        .populate('branch', 'name code type')
        .populate('servedBranches', 'name code')
        .populate('manager', 'firstName lastName email')
        .sort({ name: 1, code: 1 })
        .skip(skip)
        .limit(parseInt(limit));

    const total = await Warehouse.countDocuments(query);

    return {
        warehouses,
        total,
        page: parseInt(page),
        pages: Math.ceil(total / parseInt(limit))
    };
}

async function getWarehouse(req, id) {
    const warehouse = await Warehouse.findOne({ _id: id, company: req.user.company, isDeleted: false, ...(req.user.role !== 'employer' ? { $or: [{ branch: req.user.branch }, { isCentral: true, servedBranches: req.user.branch }] } : {}) })
        .populate('branch', 'name code type')
        .populate('manager', 'firstName lastName email');

    if (!warehouse) throw { status: 404, message: 'Warehouse not found' };

    // Item count
    const itemCount = await Inventory.countDocuments({
        warehouse: warehouse._id, isActive: true
    });

    return { ...warehouse.toObject(), itemCount };
}

async function createWarehouse(req, data) {
    await assertPlanLimit(req.user.company, 'warehouses');
    const { name, branchId, address, managerId, isDefault } = data;
    const code = String(data.code || '').trim().toUpperCase() || await nextNamedCode(Warehouse, 'code', req.user.company, 'warehouse', name, 'WHR');

    if (!branchId) throw { status: 400, message: 'Branch is required' };

    // Verify branch
    const branch = await Branch.findOne({ _id: branchId, company: req.user.company });
    if (!branch) throw { status: 404, message: 'Branch not found' };
    const isCentral = data.isCentral === true || data.isCentral === 'true';
    const servedBranches = await validateServedBranches(req.user.company, branchId, isCentral, data.servedBranchIds || []);

    // Check unique code in company
    const existing = await Warehouse.findOne({
        company: req.user.company,
        code: code.toUpperCase()
    });
    if (existing) throw { status: 400, message: `Warehouse code '${code}' already exists` };

    const warehouse = await Warehouse.create({
        company: req.user.company,
        branch: branchId,
        isCentral,
        servedBranches,
        name,
        code: code.toUpperCase(),
        address: address || {},
        manager: managerId || null,
        isDefault: !!isDefault,
        createdBy: req.user._id
    });

    // If this is default, clear others
    if (isDefault) {
        await Warehouse.updateMany(
            { branch: branchId, _id: { $ne: warehouse._id } },
            { isDefault: false }
        );
    }

    await auditHelper.log(req, {
        action: 'WAREHOUSE_CREATE',
        entityType: 'Warehouse',
        entityId: warehouse._id,
        entityName: warehouse.name,
        branch: branchId,
        changes: { after: { name, code, branchId } }
    });

    return warehouse;
}

async function updateWarehouse(req, id, data) {
    const warehouse = await Warehouse.findOne({ _id: id, company: req.user.company });
    if (!warehouse) throw { status: 404, message: 'Warehouse not found' };

    const before = {
        name: warehouse.name,
        code: warehouse.code,
        isDefault: warehouse.isDefault,
        isActive: warehouse.isActive,
        isCentral: warehouse.isCentral,
        servedBranches: warehouse.servedBranches
    };

    if (data.code && data.code.toUpperCase() !== warehouse.code) {
        const existing = await Warehouse.findOne({
            company: req.user.company,
            code: data.code.toUpperCase(),
            _id: { $ne: id }
        });
        if (existing) throw { status: 400, message: 'Warehouse code already in use' };
        warehouse.code = data.code.toUpperCase();
    }

    if (data.name !== undefined) warehouse.name = data.name;
    if (data.address !== undefined) warehouse.address = data.address;
    if (data.managerId !== undefined) warehouse.manager = data.managerId || null;
    if (data.isActive !== undefined) warehouse.isActive = data.isActive;
    if (data.isCentral !== undefined || data.servedBranchIds !== undefined) {
        const isCentral = data.isCentral === undefined ? warehouse.isCentral : data.isCentral === true || data.isCentral === 'true';
        warehouse.isCentral = isCentral;
        warehouse.servedBranches = await validateServedBranches(req.user.company, warehouse.branch, isCentral, data.servedBranchIds === undefined ? warehouse.servedBranches : data.servedBranchIds);
    }

    if (data.isDefault === true && !warehouse.isDefault) {
        // Clear other defaults in this branch
        await Warehouse.updateMany(
            { branch: warehouse.branch, _id: { $ne: id } },
            { isDefault: false }
        );
        warehouse.isDefault = true;
    } else if (data.isDefault === false) {
        warehouse.isDefault = false;
    }

    await warehouse.save();

    await auditHelper.log(req, {
        action: 'WAREHOUSE_UPDATE',
        entityType: 'Warehouse',
        entityId: warehouse._id,
        entityName: warehouse.name,
        changes: { before, after: data }
    });

    return warehouse;
}

async function deactivateWarehouse(req, id, reason) {
    const warehouse = await Warehouse.findOne({ _id: id, company: req.user.company, isDeleted: false });
    if (!warehouse) throw { status: 404, message: 'Warehouse not found' };
    warehouse.isActive = false;
    warehouse.deactivatedAt = new Date();
    warehouse.deactivatedBy = req.user._id;
    warehouse.deactivationReason = String(reason || '').trim();
    await warehouse.save();

    await auditHelper.log(req, {
        action: 'WAREHOUSE_UPDATE',
        entityType: 'Warehouse',
        entityId: warehouse._id,
        entityName: warehouse.name,
        severity: 'warning',
        changes: { reason: warehouse.deactivationReason, isActive: false }
    });

    return warehouse;
}

async function reactivateWarehouse(req, id, reason = '') {
    const warehouse = await Warehouse.findOne({ _id: id, company: req.user.company, isDeleted: false });
    if (!warehouse) throw { status: 404, message: 'Warehouse not found' };
    warehouse.isActive = true;
    warehouse.deactivatedAt = null;
    warehouse.deactivatedBy = null;
    warehouse.deactivationReason = '';
    await warehouse.save();
    await auditHelper.log(req, { action: 'WAREHOUSE_REACTIVATE', entityType: 'Warehouse', entityId: warehouse._id, entityName: warehouse.name, changes: { reason: String(reason || '').trim(), isActive: true } });
    return warehouse;
}

async function assignManager(req, id, managerId) {
    const warehouse = await Warehouse.findOne({ _id: id, company: req.user.company, isActive: true });
    if (!warehouse) throw { status: 404, message: 'Warehouse not found' };
    const manager = await User.findOne({ _id: managerId, company: req.user.company, role: 'employee', isActive: true, activeRoles: { $in: ['manager', 'stock', 'main_stock'] }, branch: warehouse.branch });
    if (!manager) throw { status: 400, message: 'Choose an active manager or stock employee from this branch' };
    warehouse.manager = manager._id;
    if (!manager.assignedWarehouses.some(id => String(id) === String(warehouse._id))) manager.assignedWarehouses.push(warehouse._id);
    await Promise.all([warehouse.save(), manager.save()]);
    await auditHelper.log(req, { action: 'WAREHOUSE_MANAGER_ASSIGN', entityType: 'Warehouse', entityId: warehouse._id, entityName: warehouse.name, changes: { managerId: manager._id } });
    return warehouse.populate([{ path: 'branch', select: 'name code' }, { path: 'manager', select: 'firstName lastName email employeeId activeRoles' }]);
}

module.exports = { listWarehouses, getWarehouse, createWarehouse, updateWarehouse, deactivateWarehouse, reactivateWarehouse, assignManager, warehouseServesBranch, validateServedBranches };
