const Store = require('../models/Store');
const Branch = require('../models/Branch');
const Inventory = require('../models/Inventory');
const User = require('../models/User');
const auditHelper = require('../utils/auditHelper');
const { nextNamedCode } = require('./sequenceService');

async function listStores(req) {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 50));
    const query = { company: req.user.company };
    const includeAllBranches = req.user.role === 'employer' && req.query.allBranches === 'true';
    if (!includeAllBranches) {
        if (req.user.role === 'employer' && req.query.branchId) query.branch = req.query.branchId;
        else if (req.user.role === 'employer' && req.branch) query.branch = req.branch;
        else if (req.query.branchId) query.branch = req.query.branchId;
    }
    if (req.query.isActive !== undefined) query.isActive = req.query.isActive === 'true';
    const [stores, total] = await Promise.all([
        Store.find(query).populate('branch', 'name code').populate('manager', 'firstName lastName').sort({ name: 1, code: 1 }).skip((page - 1) * limit).limit(limit),
        Store.countDocuments(query)
    ]);
    return { stores, total, page, pages: Math.ceil(total / limit) };
}

async function createStore(req, data) {
    if (!data.branchId) throw Object.assign(new Error('Branch is required'), { status: 400 });
    const branch = await Branch.findOne({ _id: data.branchId, company: req.user.company, isActive: true });
    if (!branch) throw Object.assign(new Error('Branch not found or inactive'), { status: 404 });
    if (data.managerId) {
        const manager = await User.findOne({ _id: data.managerId, company: req.user.company, isActive: true, role: 'employee', branch: branch._id, activeRoles: 'manager' });
        if (!manager) throw Object.assign(new Error('Manager must be active in this branch'), { status: 400 });
    }
    const code = String(data.code || '').trim().toUpperCase() || await nextNamedCode(Store, 'code', req.user.company, 'store', data.name, 'STR');
    if (await Store.exists({ company: req.user.company, code })) throw Object.assign(new Error(`Store code '${code}' already exists`), { status: 409 });
    const store = await Store.create({
        company: req.user.company, branch: branch._id, name: data.name, code,
        address: data.address || {}, manager: data.managerId || null, createdBy: req.user._id
    });
    await auditHelper.log(req, { action: 'STORE_CREATE', entityType: 'Store', entityId: store._id, entityName: store.name, branch: branch._id });
    return store;
}

async function updateStore(req, id, data) {
    const store = await Store.findOne({ _id: id, company: req.user.company });
    if (!store) throw Object.assign(new Error('Store not found'), { status: 404 });
    if (data.branchId && String(data.branchId) !== String(store.branch)) {
        const hasStock = await Inventory.exists({ company: req.user.company, store: store._id, quantity: { $gt: 0 } });
        if (hasStock) throw Object.assign(new Error('Move or sell the store stock before changing its branch'), { status: 409 });
        const branch = await Branch.findOne({ _id: data.branchId, company: req.user.company, isActive: true });
        if (!branch) throw Object.assign(new Error('Branch not found or inactive'), { status: 404 });
        store.branch = branch._id;
    }
    if (data.code && data.code.toUpperCase() !== store.code) {
        if (await Store.exists({ company: req.user.company, code: data.code.toUpperCase(), _id: { $ne: store._id } })) throw Object.assign(new Error('Store code already in use'), { status: 409 });
        store.code = data.code.toUpperCase();
    }
    for (const key of ['name', 'address', 'isActive']) if (data[key] !== undefined) store[key] = data[key];
    if (data.managerId !== undefined) store.manager = data.managerId || null;
    await store.save();
    await auditHelper.log(req, { action: 'STORE_UPDATE', entityType: 'Store', entityId: store._id, entityName: store.name, branch: store.branch });
    return store;
}

async function deactivateStore(req, id) {
    const store = await Store.findOne({ _id: id, company: req.user.company });
    if (!store) throw Object.assign(new Error('Store not found'), { status: 404 });
    const stock = await Inventory.countDocuments({ company: req.user.company, store: store._id, isActive: true, quantity: { $gt: 0 } });
    if (stock) throw Object.assign(new Error(`Cannot deactivate: ${stock} inventory item(s) still hold stock`), { status: 409 });
    store.isActive = false;
    await store.save();
    await auditHelper.log(req, { action: 'STORE_DEACTIVATE', entityType: 'Store', entityId: store._id, entityName: store.name, branch: store.branch });
    return store;
}

module.exports = { listStores, createStore, updateStore, deactivateStore };
