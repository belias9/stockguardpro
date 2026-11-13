/**
 * Receipt Service
 * Create sales, below-price approval, cashier confirmation.
 */
const Receipt = require('../models/Receipt');
const Customization = require('../models/Customization');
const Company = require('../models/company');
const Inventory = require('../models/Inventory');
const Warehouse = require('../models/Warehouse');
const Store = require('../models/Store');
const PriceApproval = require('../models/PriceApproval');
const User = require('../models/User');
const auditHelper = require('../utils/auditHelper');
const { nextSequentialCode } = require('./sequenceService');
const { getViewerRole } = require('./inventoryService');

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

// ============================================================
// Create receipt
// ============================================================
async function createReceipt(req, data) {
    const {
        items, customer, paymentMethod, paymentDetails,
        storeLocation, storeId, stockhouse, notes
    } = data;

    if (!items || !Array.isArray(items) || items.length === 0) {
        throw { status: 400, message: 'At least one item required' };
    }
    if (!storeLocation) throw { status: 400, message: 'Store location required' };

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
    if (req.user.role !== 'employer' && saleStore && saleStore.branch.toString() !== req.user.branch.toString()) {
        throw { status: 403, message: 'Sales can only be created at a store in your assigned branch' };
    }

    for (const item of items) {
        const inv = await Inventory.findOne({ _id: item.inventoryItem, company: req.user.company, isActive: true });
        if (!inv) throw { status: 404, message: `Item ${item.inventoryItem} not found` };

        if (req.user.role !== 'employer' && inv.branch.toString() !== req.user.branch.toString()) {
            // Allow cross-branch sales (interbranch), but mark it
            // No block â€” just track
        }

        const qty = parseFloat(item.quantity);
        const price = parseFloat(item.unitPrice);
        const discount = parseFloat(item.discount || 0);
        const tax = parseFloat(item.tax || 0);

        if (qty <= 0) throw { status: 400, message: `Invalid quantity for ${inv.name}` };
        if (qty > inv.quantity) throw { status: 409, message: `Insufficient stock for ${inv.name}. Available: ${inv.quantity}` };
        if (price <= 0) throw { status: 400, message: `Invalid price for ${inv.name}` };

        // Below-price detection
        if (price < inv.sellingPrice) {
            hasBelowPriceItems = true;
        }

        const lineTotal = qty * price - discount + tax;

        const originLocation = inv.locationType === 'store'
            ? await Store.findOne({ _id: inv.store, company: req.user.company }).select('name')
            : await Warehouse.findOne({ _id: inv.warehouse, company: req.user.company }).select('name');
        processedItems.push({
            inventoryItem: inv._id,
            itemCode: inv.itemCode,
            itemName: inv.name,
            quantity: qty,
            unit: inv.unit,
            unitPrice: price,
            unitCost: inv.unitCost,
            totalPrice: lineTotal,
            discount,
            tax,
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

    const totalAmount = subtotal - totalDiscount + totalTax;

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
        receiptId: await nextSequentialCode(Receipt, 'receiptId', req.user.company, 'receipt', 'RCP', 5),
        branch: branchToUse,
        items: processedItems,
        paymentMethod,
        paymentDetails: paymentDetails || {},
        customer: customer || { name: 'Walk-in Customer' },
        soldBy: req.user._id,
        soldByName: `${req.user.firstName} ${req.user.lastName}`,
        storeLocation,
        store: saleStore?._id || null,
        isInterBranch,
        isInterWarehouse,
        hasBelowPriceItems,
        status: (hasBelowPriceItems || hasCrossBranchItems) ? 'draft' : 'finalized',
        createdBy: req.user._id
    });

    await receipt.save();

    if (receipt.status === 'finalized') await deductReceiptStock(receipt, req.user);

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
    const inventories = [];
    for (const [inventoryId, line] of demand) {
        const inv = await Inventory.findOne({ _id: inventoryId, company: receipt.company, isActive: true });
        if (!inv || inv.quantity < line.quantity) throw { status: 409, message: `Insufficient stock for ${line.itemName}` };
        inventories.push([inv, line]);
    }
    for (const [inv, line] of inventories) {
        if (inv.movements.some(m => m.reference === receipt.receiptId && m.reason === `Sale ${receipt.receiptId}`)) continue;
        inv.recordMovement({ type: 'out', quantity: -line.quantity, reason: `Sale ${receipt.receiptId}`, reference: receipt.receiptId, performedBy: user?._id || receipt.soldBy, performedByName: user ? `${user.firstName} ${user.lastName}` : receipt.soldByName });
        await inv.save();
    }
    receipt.stockDeducted = true;
    await receipt.save();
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

    receipt.confirmPayment(req.user, notes || '');
    await receipt.save();
    await require('./ledgerService').postReceipt(receipt);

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
        for (const [inventoryId, line] of returns) {
            const inv = await Inventory.findOne({ _id: inventoryId, company: receipt.company });
            if (!inv) throw { status: 409, message: `Cannot restore stock for missing item ${line.itemName}` };
            if (inv.movements.some(m => m.reference === receipt.receiptId && m.reason === `Cancelled sale ${receipt.receiptId}`)) continue;
            inv.recordMovement({ type: 'return', quantity: line.quantity, reason: `Cancelled sale ${receipt.receiptId}`, reference: receipt.receiptId, performedBy: req.user._id, performedByName: `${req.user.firstName} ${req.user.lastName}` });
            await inv.save();
        }
        receipt.stockDeducted = false;
    }

    receipt.status = 'cancelled';
    receipt.cancellation = {
        cancelledAt: new Date(),
        cancelledBy: req.user._id,
        reason: reason || 'Cancelled'
    };
    await receipt.save();

    await auditHelper.log(req, {
        action: 'RECEIPT_CANCEL',
        entityType: 'Receipt',
        entityId: receipt._id,
        entityName: receipt.receiptId,
        severity: 'warning'
    });

    return receipt.toPublicJSON(getViewerRole(req.user));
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
    listReceipts, createReceipt, confirmPayment,
    disputePayment, cancelReceipt, approveBelowPrice, listPriceApprovals, rejectPriceApproval
};
