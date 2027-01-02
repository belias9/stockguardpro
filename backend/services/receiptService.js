/**
 * Receipt Service
 * Create sales, below-price approval, cashier confirmation.
 */
const Receipt = require('../models/Receipt');
const AccountingConfig = require('../models/AccountingConfig');
const Customization = require('../models/Customization');
const Company = require('../models/company');
const Inventory = require('../models/Inventory');
const Warehouse = require('../models/Warehouse');
const Store = require('../models/Store');
const PriceApproval = require('../models/PriceApproval');
const User = require('../models/User');
const mongoose = require('mongoose');
const auditHelper = require('../utils/auditHelper');
const { nextSequentialCode } = require('./sequenceService');
const { getViewerRole } = require('./inventoryService');
const notificationService = require('./notificationService');
const customerService = require('./customerService');
const ledgerService = require('./ledgerService');
const CashierSession = require('../models/CashierSession');
const AccountingEntry = require('../models/AccountingEntry');

async function ensureCreditAccountingEntry(receipt, userId) {
    if (receipt.paymentMethod !== 'credit') return null;
    const existing = await AccountingEntry.findOne({
        company: receipt.company,
        type: 'credit_sale',
        reference: receipt.receiptId
    });
    if (existing) return existing;
    const approved = receipt.status === 'finalized';
    return AccountingEntry.create({
        company: receipt.company,
        branch: receipt.branch,
        type: 'credit_sale',
        category: 'customer_credit_sale',
        description: `Credit sale ${receipt.receiptId}`,
        amount: Number(receipt.totalAmount),
        date: receipt.createdAt || new Date(),
        reference: receipt.receiptId,
        counterparty: receipt.customer?.name || 'Walk-in Customer',
        createdBy: userId || receipt.createdBy,
        status: approved ? 'approved' : 'pending',
        ...(approved ? { approvedBy: userId || receipt.createdBy, approvedAt: receipt.createdAt || new Date() } : {})
    });
}

async function notifyReceiptWarehousePickup(receipt) {
    const warehouseIds = [...new Set((receipt.items || []).filter(item => item.originWarehouse).map(item => String(item.originWarehouse)))];
    if (!warehouseIds.length) return;
    const warehouses = await Warehouse.find({ _id: { $in: warehouseIds }, company: receipt.company }).select('_id manager').lean();
    const managers = warehouses.map(warehouse => warehouse.manager).filter(Boolean);
    const assigned = await User.find({ company: receipt.company, isActive: true, $or: [
        { _id: { $in: managers } },
        { assignedWarehouses: { $in: warehouseIds } },
        { activeRoles: 'main_stock' }
    ] }).select('_id').lean();
    const recipientIds = [...new Set(assigned.map(user => String(user._id)))];
    if (recipientIds.length) await notificationService.notifyUsers({
        company: receipt.company,
        userIds: recipientIds,
        type: 'warehouse_dispatch_required',
        title: 'Prepare receipt items for pickup',
        message: `Receipt ${receipt.receiptId} includes items from your warehouse. Prepare them for pickup, then record the collector's name in Receipt Serving.`,
        page: 'receipt-service',
        entityType: 'Receipt',
        entityId: receipt._id
    });
}

async function clearConfirmedCredit(receipt, user) {
    if (receipt.paymentMethod !== 'credit') return;
    receipt.creditStatus = 'cleared';
    receipt.creditClearedAt = receipt.cashierConfirmation?.confirmedAt || new Date();
    receipt.creditClearedBy = user?._id || receipt.cashierConfirmation?.confirmedBy || null;
    await AccountingEntry.updateOne(
        { company: receipt.company, type: 'credit_sale', reference: receipt.receiptId, status: 'pending' },
        { $set: { status: 'approved', approvedBy: receipt.creditClearedBy, approvedAt: receipt.creditClearedAt } }
    );
}

function calculateConfiguredTax(taxableBase, taxRule) {
    if (!taxRule) return { amount: 0, inclusive: false };
    const base = Math.max(0, Number(taxableBase) || 0);
    const rate = Number(taxRule.rate) || 0;
    const amount = taxRule.inclusive ? base * rate / (100 + rate) : base * rate / 100;
    return { amount: Math.round(amount * 100) / 100, inclusive: !!taxRule.inclusive };
}

// ============================================================
// List receipts
// ============================================================
async function listReceipts(req) {
    const { status, paymentStatus, page = 1, limit = 20, startDate, endDate, soldBy } = req.query;
    const skip = (parseInt(page) - 1) * parseInt(limit);

    const query = { company: req.user.company };

    if (req.user.role !== 'employer') query.branch = req.user.branch;
    else if (req.branch) query.branch = req.branch;

    if (status) query.status = status;
    if (paymentStatus) query.paymentStatus = paymentStatus;
    if (soldBy) query.soldBy = soldBy;
    if (startDate || endDate) {
        query.createdAt = {};
        if (startDate) query.createdAt.$gte = new Date(startDate);
        if (endDate) query.createdAt.$lte = new Date(endDate);
    }

    // Sales sees own receipts only
    if (req.user.role === 'employee' && req.user.activeRoles?.includes('sales') && !req.user.activeRoles?.includes('manager')) {
        query.soldBy = req.user._id;
    }

    const viewerRole = getViewerRole(req.user);

    const receipts = await Receipt.find(query)
        .populate('soldBy', 'firstName lastName')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit));

    const total = await Receipt.countDocuments(query);

    return {
        receipts: receipts.map(r => r.toPublicJSON(viewerRole)),
        total,
        page: parseInt(page),
        pages: Math.ceil(total / parseInt(limit))
    };
}

function receiptServiceQuery(req, receiptId) {
    const query = { _id: receiptId, company: req.user.company };
    if (req.user.role !== 'employer') query.branch = req.branch || req.user.branch;
    else if (req.branch) query.branch = req.branch;
    return query;
}

async function listReceiptService(req) {
    const query = { company: req.user.company, receiptType: { $ne: 'refund' }, status: { $nin: ['cancelled', 'refunded'] } };
    if (req.user.role !== 'employer') {
        query.branch = req.branch || req.user.branch;
        const assignedWarehouses = (req.user.assignedWarehouses || []).map(String);
        const canSeeCompanyWarehousePickups = (req.user.activeRoles || []).includes('main_stock') && assignedWarehouses.length === 0;
        if (!req.query.unservedOnly && (canSeeCompanyWarehousePickups || assignedWarehouses.length)) {
            const pickupSource = canSeeCompanyWarehousePickups
                ? { 'items.originWarehouse': { $exists: true }, 'pickupWorkflow.status': { $in: ['pending', 'collected'] } }
                : { 'items.originWarehouse': { $in: assignedWarehouses.map(id => new mongoose.Types.ObjectId(id)) }, 'pickupWorkflow.status': { $in: ['pending', 'collected'] } };
            query.$or = [{ branch: req.branch || req.user.branch }, pickupSource];
            delete query.branch;
        }
    } else if (req.branch) query.branch = req.branch;
    if (req.query.date) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(req.query.date)) throw { status: 400, message: 'Date must use YYYY-MM-DD format' };
        const start = new Date(`${req.query.date}T00:00:00.000Z`);
        if (Number.isNaN(start.getTime())) throw { status: 400, message: 'Invalid date' };
        const end = new Date(start); end.setUTCDate(end.getUTCDate() + 1);
        query.createdAt = { $gte: start, $lt: end };
    }
    if (req.query.unservedOnly === 'true') {
        query['serviceWorkflow.startedAt'] = { $ne: null };
        query['serviceWorkflow.status'] = { $in: ['pending', 'assigned'] };
    }
    const receipts = await Receipt.find(query).sort({ createdAt: -1, _id: -1 }).limit(300).populate('branch', 'name code').lean();
    const userId = String(req.user._id);
    const isEmployer = req.user.role === 'employer';
    const roles = req.user.activeRoles || [];
    const warehouseIds = [...new Set(receipts.flatMap(receipt => (receipt.items || []).filter(item => item.originWarehouse).map(item => String(item.originWarehouse))))].map(id => new mongoose.Types.ObjectId(id));
    const warehouses = warehouseIds.length ? await Warehouse.find({ _id: { $in: warehouseIds }, company: req.user.company }).select('_id branch name').lean() : [];
    const warehouseMap = new Map(warehouses.map(warehouse => [String(warehouse._id), warehouse]));
    return { receipts: receipts.map(receipt => {
        const service = receipt.serviceWorkflow || {};
        const pickup = receipt.pickupWorkflow || {};
        const originItems = (receipt.items || []).filter(item => item.originWarehouse);
        const assignedTo = service.assignedTo ? String(service.assignedTo) : '';
        const creator = String(receipt.soldBy || '') === userId;
        const assigned = assignedTo === userId;
        const tracked = Boolean(service.startedAt);
        const originWarehouses = [...new Set(originItems.map(item => String(item.originWarehouse)))].map(id => warehouseMap.get(id)).filter(Boolean);
        const assignedWarehouses = (req.user.assignedWarehouses || []).map(String);
        const managedBranches = new Set([req.user.branch, ...(req.user.managedBranches || [])].filter(Boolean).map(String));
        const canRecordPickup = originWarehouses.length > 0 && (isEmployer ||
            (roles.includes('manager') && originWarehouses.every(warehouse => managedBranches.has(String(warehouse.branch)))) ||
            (roles.includes('main_stock') && assignedWarehouses.length === 0) ||
            ((roles.includes('stock') || roles.includes('main_stock')) && originWarehouses.every(warehouse => assignedWarehouses.includes(String(warehouse._id)))));
        return {
            _id: receipt._id,
            receiptId: receipt.receiptId,
            branch: receipt.branch,
            soldBy: receipt.soldBy,
            soldByName: receipt.soldByName,
            createdAt: receipt.createdAt,
            status: receipt.status,
            paymentStatus: receipt.paymentStatus,
            storeLocation: receipt.storeLocation,
            items: (receipt.items || []).map(item => ({ itemName: item.itemName, quantity: item.quantity, unit: item.unit, originLocationType: item.originLocationType, originWarehouseName: item.originWarehouseName || '' })),
            serviceWorkflow: {
                status: tracked ? (service.status || 'pending') : 'untracked',
                assignedTo: service.assignedTo || null,
                assignedToName: service.assignedToName || '',
                assignedByName: service.assignedByName || '',
                assignedAt: service.assignedAt || null,
                servedByName: service.servedByName || '',
                servedAt: service.servedAt || null
            },
            pickupWorkflow: {
                status: originItems.length ? (pickup.status || 'pending') : 'not_required',
                collectedByName: pickup.collectedByName || '',
                recordedByName: pickup.recordedByName || '',
                collectedAt: pickup.collectedAt || null,
                required: originItems.length > 0
            },
            permissions: {
                canAssign: tracked && creator && service.status !== 'served',
                canMarkServed: tracked && assigned && service.status !== 'served',
                canRecordPickup: false
            }
        };
    }) };
}

async function listReceiptServers(req, receiptId) {
    const receipt = await Receipt.findOne(receiptServiceQuery(req, receiptId)).select('soldBy branch serviceWorkflow.status serviceWorkflow.startedAt').lean();
    if (!receipt) throw { status: 404, message: 'Receipt not found' };
    if (String(receipt.soldBy) !== String(req.user._id)) throw { status: 403, message: 'Only the person who made this receipt can assign a server' };
    if (!receipt.serviceWorkflow?.startedAt) throw { status: 409, message: 'Serving assignment is available for receipts created after this workflow was enabled' };
    if (receipt.serviceWorkflow?.status === 'served') throw { status: 409, message: 'This receipt has already been served' };
    const users = await User.find({ company: req.user.company, branch: receipt.branch, role: 'employee', isActive: true, activeRoles: { $nin: ['manager'] } }).select('firstName lastName employeeId activeRoles').sort({ firstName: 1, lastName: 1 }).lean();
    return { users };
}

async function assignReceiptServer(req, receiptId, employeeId) {
    if (!mongoose.isValidObjectId(employeeId)) throw { status: 400, message: 'Choose a valid employee' };
    const receipt = await Receipt.findOne(receiptServiceQuery(req, receiptId));
    if (!receipt) throw { status: 404, message: 'Receipt not found' };
    if (String(receipt.soldBy) !== String(req.user._id)) throw { status: 403, message: 'Only the person who made this receipt can assign a server' };
    if (!receipt.serviceWorkflow?.startedAt) throw { status: 409, message: 'Serving assignment is available for receipts created after this workflow was enabled' };
    if (receipt.serviceWorkflow.status === 'served') throw { status: 409, message: 'This receipt has already been served' };
    const employee = await User.findOne({ _id: employeeId, company: req.user.company, branch: receipt.branch, role: 'employee', isActive: true, activeRoles: { $nin: ['manager'] } }).select('firstName lastName employeeId');
    if (!employee) throw { status: 400, message: 'Choose an active employee in this receipt branch who is not a manager' };
    receipt.serviceWorkflow.status = 'assigned';
    receipt.serviceWorkflow.assignedTo = employee._id;
    receipt.serviceWorkflow.assignedToName = `${employee.firstName} ${employee.lastName}`.trim();
    receipt.serviceWorkflow.assignedBy = req.user._id;
    receipt.serviceWorkflow.assignedByName = `${req.user.firstName} ${req.user.lastName}`.trim();
    receipt.serviceWorkflow.assignedAt = new Date();
    await receipt.save();
    await notificationService.notifyUsers({ company: req.user.company, userIds: [employee._id], type: 'receipt_service_assigned', title: 'Receipt assigned to you', message: `Receipt ${receipt.receiptId} was assigned to you to serve.`, page: 'receipt-service', entityType: 'Receipt', entityId: receipt._id });
    await auditHelper.log(req, { action: 'RECEIPT_SERVICE_ASSIGN', entityType: 'Receipt', entityId: receipt._id, entityName: receipt.receiptId, changes: { assignedTo: receipt.serviceWorkflow.assignedToName } });
    return { receiptId: receipt.receiptId, serviceWorkflow: receipt.serviceWorkflow };
}

async function markReceiptServed(req, receiptId, collectedByName = 'Client') {
    const receipt = await Receipt.findOne(receiptServiceQuery(req, receiptId));
    if (!receipt) throw { status: 404, message: 'Receipt not found' };
    if (!receipt.serviceWorkflow?.startedAt) throw { status: 409, message: 'Serving status is not tracked for this older receipt' };
    if (receipt.serviceWorkflow.status === 'served') throw { status: 409, message: 'This receipt is already marked served' };
    if (String(receipt.soldBy) !== String(req.user._id) && String(receipt.serviceWorkflow.assignedTo || '') !== String(req.user._id)) throw { status: 403, message: 'Only the receipt creator or assigned employee can mark it served' };
    if (receipt.status !== 'finalized') throw { status: 409, message: 'Only a finalized receipt can be marked served' };
    const pickupName = String(collectedByName || 'Client').trim().slice(0, 120) || 'Client';
    receipt.pickupWorkflow.status = 'collected';
    receipt.pickupWorkflow.collectedByName = pickupName;
    receipt.pickupWorkflow.recordedBy = req.user._id;
    receipt.pickupWorkflow.recordedByName = `${req.user.firstName || ''} ${req.user.lastName || ''}`.trim();
    receipt.pickupWorkflow.collectedAt = new Date();
    receipt.serviceWorkflow.status = 'served';
    receipt.serviceWorkflow.servedBy = req.user._id;
    receipt.serviceWorkflow.servedByName = `${req.user.firstName} ${req.user.lastName}`.trim();
    receipt.serviceWorkflow.servedAt = new Date();
    await receipt.save();
    await auditHelper.log(req, { action: 'RECEIPT_MARK_SERVED', entityType: 'Receipt', entityId: receipt._id, entityName: receipt.receiptId });
    return { receiptId: receipt.receiptId, serviceWorkflow: receipt.serviceWorkflow };
}

async function recordReceiptPickup(req, receiptId, collectedByName) {
    // Warehouse staff may be assigned to a warehouse outside their home branch.
    // Company scope is safe here because the source-warehouse role check below is
    // mandatory before any receipt update is made.
    const receiptQuery = req.user.role === 'employer'
        ? receiptServiceQuery(req, receiptId)
        : { _id: receiptId, company: req.user.company };
    const receipt = await Receipt.findOne(receiptQuery).select('company branch receiptId items pickupWorkflow serviceWorkflow');
    if (!receipt) throw { status: 404, message: 'Receipt not found' };
    if (String(receipt.serviceWorkflow?.assignedTo || '') !== String(req.user._id)) throw { status: 403, message: 'Only the employee assigned to serve this receipt can record pickup' };
    if (!receipt.serviceWorkflow?.startedAt) throw { status: 409, message: 'Pickup tracking is not enabled for this older receipt' };
    if (receipt.pickupWorkflow?.status === 'collected') throw { status: 409, message: 'Pickup has already been recorded' };
    const warehouseIds = [...new Set(receipt.items.filter(item => item.originWarehouse).map(item => String(item.originWarehouse)))].map(id => new mongoose.Types.ObjectId(id));
    if (!warehouseIds.length) throw { status: 400, message: 'This receipt has no warehouse items to collect' };
    const warehouses = await Warehouse.find({ company: req.user.company, _id: { $in: warehouseIds } }).select('_id branch').lean();
    if (req.user.role !== 'employer') {
        const roles = req.user.activeRoles || [];
        const assigned = (req.user.assignedWarehouses || []).map(String);
        const managed = new Set([req.user.branch, ...(req.user.managedBranches || [])].filter(Boolean).map(String));
        const managerCanCollect = roles.includes('manager') && warehouses.length === warehouseIds.length && warehouses.every(warehouse => managed.has(String(warehouse.branch)));
        const mainStockCanCollect = roles.includes('main_stock') && assigned.length === 0;
        const assignedStockCanCollect = (roles.includes('stock') || roles.includes('main_stock')) && warehouses.length === warehouseIds.length && warehouses.every(warehouse => assigned.includes(String(warehouse._id)));
        if (!managerCanCollect && !mainStockCanCollect && !assignedStockCanCollect) throw { status: 403, message: 'Only personnel assigned to all source warehouses can record this pickup' };
    }
    receipt.pickupWorkflow.status = 'collected';
    receipt.pickupWorkflow.collectedByName = String(collectedByName || '').trim().slice(0, 120);
    receipt.pickupWorkflow.recordedBy = req.user._id;
    receipt.pickupWorkflow.recordedByName = `${req.user.firstName} ${req.user.lastName}`.trim();
    receipt.pickupWorkflow.collectedAt = new Date();
    await receipt.save();
    await auditHelper.log(req, { action: 'RECEIPT_WAREHOUSE_PICKUP', entityType: 'Receipt', entityId: receipt._id, entityName: receipt.receiptId, changes: { collectedBy: receipt.pickupWorkflow.collectedByName } });
    return { receiptId: receipt.receiptId, pickupWorkflow: receipt.pickupWorkflow };
}

// ============================================================
// Create receipt
// ============================================================
async function createReceipt(req, data) {
    const {
        items, customer, paymentMethod, paymentDetails,
        storeLocation, storeId, stockhouse, notes
    } = data;

    const isCashier = req.user.role !== 'employer' && req.user.activeRoles?.includes('cashier') && !req.user.activeRoles?.includes('manager');
    if (isCashier) {
        const today = new Date(); today.setHours(0, 0, 0, 0);
        const session = await CashierSession.findOne({ cashier: req.user._id, date: today }).select('status');
        if (session?.status === 'closed') throw { status: 409, message: 'This cashier session is closed. Only the employer can reopen it.' };
    }

    if (!items || !Array.isArray(items) || items.length === 0) {
        throw { status: 400, message: 'At least one item required' };
    }
    if (!storeLocation) throw { status: 400, message: 'Store location required' };

    const accountingConfig = await AccountingConfig.findOne({ company: req.user.company }).lean();
    const configuredTaxRates = new Map((accountingConfig?.taxRates || []).filter(rate => rate.isActive !== false).map(rate => [String(rate.code).toUpperCase(), rate]));
    const processedItems = [];
    let subtotal = 0, totalCost = 0, totalDiscount = 0, totalTax = 0;
    let hasBelowPriceItems = false;
    let originLocations = new Set();
    let originBranches = new Set();
    let hasCrossBranchItems = false;

    const saleStore = storeId
        ? await Store.findOne({ _id: storeId, company: req.user.company, isActive: true })
        : null;
    if (storeId && !saleStore) throw { status: 404, message: 'Store not found or inactive' };
    const canCrossBranchSale = req.user.role === 'employer' || req.user.activeRoles?.includes('manager') || req.user.delegatedPermissions?.some(p => p.enabled && p.key === 'receipts.create');
    if (req.user.role !== 'employer' && saleStore && saleStore.branch.toString() !== req.user.branch.toString() && !canCrossBranchSale) {
        throw { status: 403, message: 'Sales can only be created at a store in your assigned branch' };
    }

    for (const item of items) {
        const inv = await Inventory.findOne({ _id: item.inventoryItem, company: req.user.company, isActive: true });
        if (!inv) throw { status: 404, message: `Item ${item.inventoryItem} not found` };

        if (req.user.role !== 'employer' && inv.branch.toString() !== req.user.branch.toString()) {
            // Allow cross-branch sales (interbranch), but mark it
            // No block â€” just track
        }

        const cartons = item.cartons !== undefined && item.cartons !== '' && item.cartons !== null ? Number(item.cartons) : null;
        const quantityPerCarton = cartons !== null ? Number(item.quantityPerCarton || inv.quantityPerCarton) : null;
        const suppliedCartonPrice = cartons !== null && item.cartonPrice !== undefined && item.cartonPrice !== '' ? Number(item.cartonPrice) : null;
        if (cartons !== null && (!Number.isFinite(cartons) || cartons <= 0 || !Number.isFinite(quantityPerCarton) || quantityPerCarton <= 0 || (suppliedCartonPrice !== null && (!Number.isFinite(suppliedCartonPrice) || suppliedCartonPrice <= 0)))) {
            throw { status: 400, message: `Invalid carton quantity for ${inv.name}` };
        }
        const qty = cartons !== null ? cartons * quantityPerCarton : parseFloat(item.quantity);
        const price = suppliedCartonPrice !== null ? suppliedCartonPrice / quantityPerCarton : parseFloat(item.unitPrice);
        const discount = parseFloat(item.discount || 0);
        const taxCode = String(item.taxCode || data.taxCode || '').trim().toUpperCase();
        const configuredTax = taxCode ? configuredTaxRates.get(taxCode) : null;
        if (taxCode && !configuredTax) throw { status: 400, message: `Tax code ${taxCode} is not configured for this company` };
        const taxableBase = Math.max(0, qty * price - discount);
        const { amount: tax, inclusive: taxInclusive } = calculateConfiguredTax(taxableBase, configuredTax);

        if (qty <= 0) throw { status: 400, message: `Invalid quantity for ${inv.name}` };
        if (qty > inv.quantity) throw { status: 409, message: `Insufficient stock for ${inv.name}. Available: ${inv.quantity}` };
        if (price <= 0) throw { status: 400, message: `Invalid price for ${inv.name}` };

        // Below-price detection
        if (price < inv.sellingPrice) {
            hasBelowPriceItems = true;
        }

        const lineTotal = qty * price - discount + (taxInclusive ? 0 : tax);

        const originLocation = inv.locationType === 'store'
            ? await Store.findOne({ _id: inv.store, company: req.user.company }).select('name')
            : await Warehouse.findOne({ _id: inv.warehouse, company: req.user.company }).select('name');
        processedItems.push({
            inventoryItem: inv._id,
            itemCode: inv.itemCode,
            itemName: inv.name,
            quantity: qty,
            cartons,
            quantityPerCarton,
            cartonPrice: cartons !== null ? (suppliedCartonPrice !== null ? suppliedCartonPrice : price * quantityPerCarton) : null,
            unit: inv.unit,
            unitPrice: price,
            unitCost: inv.unitCost,
            totalPrice: lineTotal,
            discount,
            tax,
            taxCode,
            taxInclusive,
            taxAccountCode: configuredTax?.accountCode || '2100',
            originWarehouse: inv.locationType === 'warehouse' ? inv.warehouse : null,
            originWarehouseName: inv.locationType === 'warehouse' ? (originLocation?.name || '') : '',
            originStore: inv.locationType === 'store' ? inv.store : null,
            originStoreName: inv.locationType === 'store' ? (originLocation?.name || '') : '',
            originLocationType: inv.locationType || 'warehouse'
        });

        subtotal += qty * price;
        totalCost += qty * inv.unitCost;
        totalDiscount += discount;
        totalTax += tax;

        originLocations.add(`${inv.locationType || 'warehouse'}:${(inv.locationType === 'store' ? inv.store : inv.warehouse).toString()}`);
        originBranches.add(inv.branch.toString());
        if (req.user.role !== 'employer' && inv.branch.toString() !== req.user.branch.toString()) hasCrossBranchItems = true;
    }

    const requestedByInventory = new Map();
    for (const line of processedItems) {
        const key = line.inventoryItem.toString();
        requestedByInventory.set(key, (requestedByInventory.get(key) || 0) + line.quantity);
    }
    for (const [inventoryId, quantity] of requestedByInventory) {
        const current = await Inventory.findOne({ _id: inventoryId, company: req.user.company, isActive: true }).select('name quantity');
        if (!current || quantity > current.quantity) throw { status: 409, message: `Insufficient stock for ${current?.name || 'an item'}. Available: ${current?.quantity ?? 0}, requested: ${quantity}` };
    }

    const totalAmount = Math.round(processedItems.reduce((sum, item) => sum + Number(item.totalPrice || 0), 0) * 100) / 100;

    const isInterWarehouse = originLocations.size > 1;
    const isInterBranch = originBranches.size > 1 || hasCrossBranchItems;

        // Create receipt
        const firstItem = processedItems[0];
    const inv = await Inventory.findById(firstItem.inventoryItem).select('branch');
    const branchToUse = saleStore?.branch || req.user.branch || inv?.branch || null;

    if (!branchToUse) {
        throw { status: 400, message: 'Branch could not be determined from items' };
    }

    const receipt = new Receipt({
        company: req.user.company,
        receiptId: await nextSequentialCode(Receipt, 'receiptId', req.user.company, 'receipt', 'RCP', 4),
        branch: branchToUse,
        items: processedItems,
        paymentMethod,
        paymentDetails: paymentDetails || {},
        customer: customer || { name: 'Walk-in Customer' },
        soldBy: req.user._id,
        soldByName: `${req.user.firstName} ${req.user.lastName}`,
        serviceWorkflow: { status: 'pending', startedAt: new Date() },
        pickupWorkflow: { status: processedItems.some(item => item.originWarehouse) ? 'pending' : 'not_required' },
        storeLocation,
        store: saleStore?._id || null,
        isInterBranch,
        isInterWarehouse,
        hasBelowPriceItems,
        status: (hasBelowPriceItems || hasCrossBranchItems) ? 'draft' : 'finalized',
        createdBy: req.user._id
    });

    if (paymentMethod === 'credit') receipt.creditStatus = 'pending_confirmation';

    await receipt.save();

    // Keep the credit sale in accounting from the moment the receipt exists.
    // A draft remains pending until it is finally confirmed; no transaction is
    // silently discarded if the receipt is later rejected or disputed.
    await ensureCreditAccountingEntry(receipt, req.user._id);

    // Customer capture is deliberately best-effort: a malformed customer
    // profile must never prevent a valid sale from being recorded.
    const hasEnteredCustomer = customer && (customer.phone || (customer.name && customer.name !== 'Walk-in Customer'));
    if (hasEnteredCustomer) {
        try { await customerService.upsertFromReceipt(req, customer, totalAmount, receipt.createdAt); }
        catch (err) { console.warn('[Receipt] Customer upsert skipped:', err.message); }
    }

    if (receipt.status === 'finalized') {
        await deductReceiptStock(receipt, req.user);
        await notifyReceiptWarehousePickup(receipt);
    }

    // If below-price, create approval request
    if (hasBelowPriceItems || hasCrossBranchItems) {
        for (const item of processedItems) {
            const inv = await Inventory.findById(item.inventoryItem);
            const belowPrice = item.unitPrice < inv.sellingPrice;
            const crossBranch = req.user.role !== 'employer' && inv.branch.toString() !== req.user.branch.toString();
            for (const type of [...(belowPrice ? ['below_price'] : []), ...(crossBranch ? ['cross_branch_sale'] : [])]) {
                const pa = new PriceApproval({
                    company: req.user.company,
                    branch: req.user.branch,
                    type,
                    requestedBy: req.user._id,
                    requestedByName: `${req.user.firstName} ${req.user.lastName}`,
                    inventoryItem: item.inventoryItem,
                    itemCode: item.itemCode,
                    itemName: item.itemName,
                    quantity: item.quantity,
                    unit: item.unit,
                    listedPrice: inv.sellingPrice,
                    proposedPrice: item.unitPrice,
                    reason: type === 'cross_branch_sale' ? (notes || 'Cross-branch stock sale') : (notes || 'Below listed price'),
                    receipt: receipt._id
                });
                await pa.save();
                if (crossBranch && item.originWarehouse) {
                    const assigned = await User.find({ company: req.user.company, isActive: true, $or: [{ role: 'employer' }, { activeRoles: 'manager' }, { assignedWarehouses: item.originWarehouse }] }).select('_id').lean();
                    await notificationService.notifyUsers({ company: req.user.company, userIds: assigned.map(user => user._id), type: 'cross_branch_sale_requested', title: 'Cross-branch sale request', message: `${req.user.firstName} ${req.user.lastName} requested ${item.quantity} ${item.unit} of ${item.itemName} from your warehouse for another branch.`, page: 'manager-approvals', entityType: 'PriceApproval', entityId: pa._id });
                }
            }
        }
    }

    await auditHelper.log(req, {
        action: 'RECEIPT_CREATE',
        entityType: 'Receipt',
        entityId: receipt._id,
        entityName: receipt.receiptId,
        changes: { after: { totalAmount, hasBelowPriceItems } }
    });

    return receipt.toPublicJSON(getViewerRole(req.user));
}

async function deductReceiptStock(receipt, user) {
    if (receipt.stockDeducted) return;
    const demand = new Map();
    for (const line of receipt.items) {
        const key = line.inventoryItem.toString();
        const entry = demand.get(key) || { quantity: 0, itemName: line.itemName };
        entry.quantity += line.quantity;
        demand.set(key, entry);
    }
    const apply = async session => {
        for (const [inventoryId, line] of demand) {
            const query = Inventory.findOne({ _id: inventoryId, company: receipt.company, isActive: true });
            const inv = session ? query.session(session) : query;
            const item = await inv;
            if (!item || item.quantity < line.quantity) throw { status: 409, message: `Insufficient stock for ${line.itemName}` };
            if (item.movements.some(m => m.reference === receipt.receiptId && m.reason === `Sale ${receipt.receiptId}`)) continue;
            item.recordMovement({ type: 'out', quantity: -line.quantity, reason: `Sale ${receipt.receiptId}`, reference: receipt.receiptId, performedBy: user?._id || receipt.soldBy, performedByName: user ? `${user.firstName} ${user.lastName}` : receipt.soldByName });
            await item.save(session ? { session } : undefined);
        }
        receipt.stockDeducted = true;
        await receipt.save(session ? { session } : undefined);
    };
    const session = await mongoose.startSession();
    try {
        await session.withTransaction(async () => {
            await apply(session);
        });
    } catch (err) {
        if (/transaction numbers are only allowed|replica set|mongos/i.test(String(err.message || err))) {
            await apply(null);
        } else throw err;
    } finally {
        await session.endSession();
    }
}

// ============================================================
// Cashier confirms payment
// ============================================================
async function confirmPayment(req, id, notes) {
    const receipt = await Receipt.findOne({ _id: id, company: req.user.company });
    if (!receipt) throw { status: 404, message: 'Receipt not found' };

    if (req.user.role !== 'employer' && receipt.branch.toString() !== req.user.branch.toString()) {
        throw { status: 403, message: 'Not authorized' };
    }

    const isCashier = req.user.role !== 'employer' && req.user.activeRoles?.includes('cashier') && !req.user.activeRoles?.includes('manager');
    const isReconfirmation = receipt.paymentStatus === 'confirmed' && receipt.requiresCashierReconfirmation;
    if (receipt.paymentStatus === 'confirmed' && !isReconfirmation) throw { status: 400, message: 'Payment already confirmed' };
    if (isReconfirmation && !isCashier) throw { status: 403, message: 'Only the cashier can reconfirm this payment' };
    if (isReconfirmation) {
        receipt.requiresCashierReconfirmation = false;
        receipt.cashierConfirmation.confirmedBy = req.user._id;
        receipt.cashierConfirmation.confirmedByName = `${req.user.firstName} ${req.user.lastName}`;
        receipt.cashierConfirmation.confirmedAt = new Date();
        receipt.cashierConfirmation.notes = notes || 'Cashier reconfirmed';
    } else {
        receipt.confirmPayment(req.user, notes || '');
        if (!isCashier) {
            receipt.requiresCashierReconfirmation = true;
            receipt.previousConfirmation = { confirmedByName: `${req.user.firstName} ${req.user.lastName}`, confirmedAt: new Date(), notes: notes || '' };
        }
    }
    if (isCashier && receipt.paymentMethod === 'credit') await clearConfirmedCredit(receipt, req.user);
    await receipt.save();
    if (isCashier) await require('./ledgerService').postReceipt(receipt);

    await auditHelper.log(req, {
        action: 'PAYMENT_CONFIRM',
        entityType: 'Receipt',
        entityId: receipt._id,
        entityName: receipt.receiptId
    });

    return receipt.toPublicJSON(getViewerRole(req.user));
}

// ============================================================
// Cashier disputes
// ============================================================
async function disputePayment(req, id, reason) {
    const receipt = await Receipt.findOne({ _id: id, company: req.user.company });
    if (!receipt) throw { status: 404, message: 'Receipt not found' };

    if (req.user.role !== 'employer' && receipt.branch.toString() !== req.user.branch.toString()) {
        throw { status: 403, message: 'Not authorized' };
    }

    receipt.disputePayment(req.user, reason);
    await receipt.save();

    await auditHelper.log(req, {
        action: 'PAYMENT_DISPUTE',
        entityType: 'Receipt',
        entityId: receipt._id,
        entityName: receipt.receiptId,
        severity: 'warning'
    });

    return receipt.toPublicJSON(getViewerRole(req.user));
}

// ============================================================
// Cancel receipt
// ============================================================
async function cancelReceipt(req, id, reason) {
    const receipt = await Receipt.findOne({ _id: id, company: req.user.company });
    if (!receipt) throw { status: 404, message: 'Receipt not found' };

    if (receipt.status === 'cancelled') throw { status: 400, message: 'Already cancelled' };
    if (receipt.status === 'refunded') throw { status: 400, message: 'Already refunded' };

    if (receipt.withdrawalStatus === 'completed') {
        throw { status: 400, message: 'Cannot cancel: withdrawal already completed' };
    }

    if (receipt.stockDeducted) {
        const returns = new Map();
        for (const line of receipt.items) {
            const key = line.inventoryItem.toString();
            const entry = returns.get(key) || { quantity: 0, itemName: line.itemName };
            entry.quantity += line.quantity;
            returns.set(key, entry);
        }
        const session = await mongoose.startSession();
        try {
            await session.withTransaction(async () => {
                for (const [inventoryId, line] of returns) {
                    const inv = await Inventory.findOne({ _id: inventoryId, company: receipt.company }).session(session);
                    if (!inv) throw { status: 409, message: `Cannot restore stock for missing item ${line.itemName}` };
                    if (inv.movements.some(m => m.reference === receipt.receiptId && m.reason === `Cancelled sale ${receipt.receiptId}`)) continue;
                    inv.recordMovement({ type: 'return', quantity: line.quantity, reason: `Cancelled sale ${receipt.receiptId}`, reference: receipt.receiptId, performedBy: req.user._id, performedByName: `${req.user.firstName} ${req.user.lastName}` });
                    await inv.save({ session });
                }
                receipt.stockDeducted = false;
                receipt.status = 'cancelled';
                receipt.cancellation = { cancelledAt: new Date(), cancelledBy: req.user._id, reason: reason || 'Cancelled' };
                await receipt.save({ session });
            });
        } finally {
            await session.endSession();
        }
    } else {
        receipt.status = 'cancelled';
        receipt.cancellation = { cancelledAt: new Date(), cancelledBy: req.user._id, reason: reason || 'Cancelled' };
        await receipt.save();
    }

    await auditHelper.log(req, {
        action: 'RECEIPT_CANCEL',
        entityType: 'Receipt',
        entityId: receipt._id,
        entityName: receipt.receiptId,
        severity: 'warning'
    });

    return receipt.toPublicJSON(getViewerRole(req.user));
}

// Only unpaid draft receipts can be edited. Finalized or stock-affecting
// receipts remain immutable and must use the cancellation workflow.
async function updateReceipt(req, id, data = {}) {
    const receipt = await Receipt.findOne({ _id: id, company: req.user.company });
    if (!receipt) throw { status: 404, message: 'Receipt not found' };
    const requiresApproval = req.user.role !== 'employer' && (receipt.status !== 'draft' || receipt.paymentStatus !== 'pending' || receipt.stockDeducted);
    if (req.user.role !== 'employer') {
        if (String(receipt.branch) !== String(req.user.branch)) throw { status: 403, message: 'Not authorized for this branch' };
        if (!req.user.activeRoles?.includes('manager') && String(receipt.soldBy) !== String(req.user._id)) throw { status: 403, message: 'Only the salesperson who created this receipt can request changes' };
    }
    const changes = { customer: data.customer, paymentMethod: data.paymentMethod };
    if (changes.paymentMethod !== undefined && !Receipt.schema.path('paymentMethod').enumValues.includes(changes.paymentMethod)) throw { status: 400, message: 'Invalid payment method' };
    if (requiresApproval) {
        const ManagementApproval = require('../models/ManagementApproval');
        const approval = await ManagementApproval.create({ company: req.user.company, branch: receipt.branch, type: 'receipt_edit', targetUser: req.user._id, requestedBy: req.user._id, payload: { receiptId: receipt._id, changes } });
        return { pendingApproval: true, approval, message: 'Receipt changes were submitted for approval.' };
    }
    if (data.customer !== undefined) {
        if (!data.customer || typeof data.customer !== 'object') throw { status: 400, message: 'Customer details must be an object' };
        receipt.customer = { name: String(data.customer.name || 'Walk-in Customer').trim().slice(0, 160), phone: String(data.customer.phone || '').trim().slice(0, 40), email: String(data.customer.email || '').trim().slice(0, 160) };
    }
    if (data.paymentMethod !== undefined) {
        if (!Receipt.schema.path('paymentMethod').enumValues.includes(data.paymentMethod)) throw { status: 400, message: 'Invalid payment method' };
        receipt.paymentMethod = data.paymentMethod;
    }
    await receipt.save();
    await auditHelper.log(req, { action: 'RECEIPT_UPDATE', entityType: 'Receipt', entityId: receipt._id, entityName: receipt.receiptId });
    return receipt.toPublicJSON(getViewerRole(req.user));
}

async function requestRefund(req, id, data = {}) {
    const original = await Receipt.findOne({ _id: id, company: req.user.company }).populate('items.inventoryItem');
    if (!original || original.receiptType === 'refund') throw { status: 404, message: 'Original sale receipt not found' };
    if (!['finalized', 'refunded'].includes(original.status) || !original.stockDeducted) throw { status: 400, message: 'Only a finalized sale with deducted stock can be refunded' };
    if (original.status === 'refunded') throw { status: 409, message: 'This receipt has already been refunded' };
    if (req.user.role !== 'employer' && String(original.branch) !== String(req.user.branch) && !req.user.activeRoles?.includes('manager')) throw { status: 403, message: 'Refund must be requested from the source branch' };
    const receiptId = await nextSequentialCode(Receipt, 'receiptId', req.user.company, 'RFD');
    const refund = await Receipt.create({ company: original.company, branch: original.branch, receiptId, receiptType: 'refund', originalReceipt: original._id, items: original.items.map(item => item.toObject()), paymentMethod: original.paymentMethod, paymentStatus: 'confirmed', customer: original.customer, soldBy: req.user._id, soldByName: `${req.user.firstName} ${req.user.lastName}`, storeLocation: original.storeLocation, store: original.store, status: 'finalized', stockDeducted: false, createdBy: req.user._id, refundWorkflow: { state: 'pending_approval', requestedBy: req.user._id, requestedAt: new Date(), reason: String(data.reason || 'Customer return').trim().slice(0, 500) } });
    await auditHelper.log(req, { action: 'REFUND_REQUESTED', entityType: 'Receipt', entityId: refund._id, entityName: refund.receiptId, changes: { originalReceipt: original.receiptId } });
    return refund.toPublicJSON(getViewerRole(req.user));
}

async function approveRefund(req, id) {
    const refund = await Receipt.findOne({ _id: id, company: req.user.company, receiptType: 'refund' });
    if (!refund || refund.refundWorkflow?.state !== 'pending_approval') throw { status: 404, message: 'Pending refund not found' };
    if (req.user.role !== 'employer' && !req.user.activeRoles?.includes('manager')) throw { status: 403, message: 'Only a manager or employer can approve refunds' };
    if (String(refund.requestedBy) === String(req.user._id)) throw { status: 400, message: 'The requester cannot approve their own refund' };
    refund.refundWorkflow.state = 'approved'; refund.refundWorkflow.approvedBy = req.user._id; refund.refundWorkflow.approvedAt = new Date(); await refund.save();
    return refund.toPublicJSON(getViewerRole(req.user));
}

async function confirmRefundReturn(req, id) {
    const refund = await Receipt.findOne({ _id: id, company: req.user.company, receiptType: 'refund' });
    if (!refund || refund.refundWorkflow?.state !== 'approved') throw { status: 404, message: 'Approved refund not found' };
    if (req.user.role !== 'employer' && !req.user.activeRoles?.includes('manager')) throw { status: 403, message: 'Only the source location manager or employer can confirm returned goods' };
    if (req.user.role !== 'employer' && String(refund.branch) !== String(req.user.branch)) throw { status: 403, message: 'Return must be confirmed by the source branch manager' };
    const applyReturn = async session => {
        for (const line of refund.items) {
            const query = Inventory.findOne({ _id: line.inventoryItem, company: refund.company, isActive: true });
            const item = await (session ? query.session(session) : query);
            if (!item) throw { status: 409, message: `Inventory item ${line.itemName} no longer exists` };
            if (item.movements.some(m => m.reference === refund.receiptId && m.reason === `Refund ${refund.receiptId}`)) continue;
            item.recordMovement({ type: 'return', quantity: line.quantity, reason: `Refund ${refund.receiptId}`, reference: refund.receiptId, performedBy: req.user._id, performedByName: `${req.user.firstName} ${req.user.lastName}` });
            await item.save(session ? { session } : undefined);
        }
        refund.refundWorkflow.state = 'return_confirmed'; refund.refundWorkflow.sourceConfirmedBy = req.user._id; refund.refundWorkflow.sourceConfirmedAt = new Date(); refund.stockDeducted = true; await refund.save(session ? { session } : undefined);
        const originalQuery = Receipt.findOne({ _id: refund.originalReceipt, company: refund.company });
        const original = await (session ? originalQuery.session(session) : originalQuery);
        if (original) { original.status = 'refunded'; original.refund = { refundedAt: new Date(), refundedBy: req.user._id, reason: refund.refundWorkflow.reason, refundAmount: refund.totalAmount, itemsRefunded: refund.items.map(item => ({ item: item.inventoryItem, quantity: item.quantity, refundAmount: item.totalPrice })) }; await original.save(session ? { session } : undefined); }
    };
    const session = await mongoose.startSession();
    try { await session.withTransaction(async () => { await applyReturn(session); }); }
    catch (err) { if (/transaction numbers are only allowed|replica set|mongos/i.test(String(err.message || err))) await applyReturn(null); else throw err; }
    finally { await session.endSession(); }
    await auditHelper.log(req, { action: 'REFUND_RETURN_CONFIRMED', entityType: 'Receipt', entityId: refund._id, entityName: refund.receiptId, severity: 'warning' });
    return refund.toPublicJSON(getViewerRole(req.user));
}

// ============================================================
// Approve below-price (from PriceApproval)
// ============================================================
async function approveBelowPrice(req, approvalId) {
    const pa = await PriceApproval.findOne({ _id: approvalId, company: req.user.company, status: 'pending' });
    if (!pa) throw { status: 404, message: 'Approval not found or already processed' };

    // Only manager or employer
    if (req.user.role !== 'employer' && !req.user.activeRoles?.includes('manager')) {
        throw { status: 403, message: 'Only manager or employer can approve below-price sales' };
    }
    if (req.user.role !== 'employer' && pa.branch.toString() !== req.user.branch.toString()) throw { status: 403, message: 'Approval belongs to another branch' };

    const receipt = pa.receipt ? await Receipt.findOne({ _id: pa.receipt, company: req.user.company }) : null;
    if (pa.receipt && (!receipt || receipt.status !== 'draft')) throw { status: 409, message: 'This receipt is no longer awaiting approval' };

    // Cannot approve own request
    if (pa.requestedBy.toString() === req.user._id.toString()) {
        throw { status: 400, message: 'You cannot approve your own below-price request' };
    }

    pa.approve(req.user, req.body?.comments || '');
    await pa.save();

    // If all below-price approvals for this receipt are done â†’ finalize receipt
    if (receipt) {
        const stillPending = await PriceApproval.countDocuments({
            receipt: pa.receipt, status: 'pending'
        });
        if (stillPending === 0) {
            receipt.status = 'finalized';
            await receipt.save();
            await deductReceiptStock(receipt, req.user);
            await notifyReceiptWarehousePickup(receipt);
        }
    }

    await auditHelper.log(req, {
        action: 'PRICE_APPROVAL_APPROVE',
        entityType: 'PriceApproval',
        entityId: pa._id,
        entityName: pa.approvalId
    });

    return pa.toPublicJSON();
}

async function listPriceApprovals(req) {
    const query = { company: req.user.company, status: req.query.status || 'pending' };
    if (req.user.role !== 'employer') query.branch = req.user.branch;
    else if (req.branch) query.branch = req.branch;
    const approvals = await PriceApproval.find(query).sort({ createdAt: -1 }).limit(100);
    return { approvals: approvals.map(item => item.toPublicJSON()) };
}

async function rejectPriceApproval(req, approvalId, reason) {
    const query = { _id: approvalId, company: req.user.company, status: 'pending' };
    if (req.user.role !== 'employer') query.branch = req.user.branch;
    const approval = await PriceApproval.findOne(query);
    if (!approval) throw { status: 404, message: 'Approval not found or already processed' };
    if (req.user.role !== 'employer' && !req.user.activeRoles?.includes('manager')) throw { status: 403, message: 'Only manager or employer can reject sales approvals' };
    if (approval.requestedBy.toString() === req.user._id.toString()) throw { status: 400, message: 'You cannot reject your own request' };
    approval.reject(req.user, reason || 'Rejected by manager');
    await approval.save();
    if (approval.receipt) await PriceApproval.updateMany({ receipt: approval.receipt, company: req.user.company, status: 'pending', _id: { $ne: approval._id } }, {
        $set: { status: 'rejected', 'approval.rejectedBy': req.user._id, 'approval.rejectedByName': `${req.user.firstName} ${req.user.lastName}`, 'approval.rejectedAt': new Date(), 'approval.rejectionReason': 'Related approval was rejected' }
    });
    const receipt = approval.receipt ? await Receipt.findOne({ _id: approval.receipt, company: req.user.company }) : null;
    if (receipt && receipt.status === 'draft') {
        receipt.status = 'cancelled';
        receipt.cancellation = { cancelledAt: new Date(), cancelledBy: req.user._id, reason: `Approval rejected: ${reason || 'Rejected by manager'}` };
        await receipt.save();
    }
    await auditHelper.log(req, { action: 'PRICE_APPROVAL_REJECT', entityType: 'PriceApproval', entityId: approval._id, entityName: approval.approvalId, severity: 'warning' });
    return approval.toPublicJSON();
}

module.exports = {
    listReceipts, createReceipt, confirmPayment, requestRefund, approveRefund, confirmRefundReturn,
    disputePayment, cancelReceipt, updateReceipt, approveBelowPrice, listPriceApprovals, rejectPriceApproval,
    calculateConfiguredTax, clearConfirmedCredit, listReceiptService, listReceiptServers,
    assignReceiptServer, markReceiptServed, recordReceiptPickup
};
