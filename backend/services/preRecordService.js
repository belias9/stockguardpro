/**
 * PreRecord Service
 * Shop buyer creates purchase → Stock confirms → Inventory updated.
 */
const PreRecord = require('../models/PreRecord');
const Inventory = require('../models/Inventory');
const Warehouse = require('../models/Warehouse');
const auditHelper = require('../utils/auditHelper');
const AccountingEntry = require('../models/AccountingEntry');
const ledgerService = require('./ledgerService');
const { nextNamedCode, nextSequentialCode } = require('./sequenceService');
const { isValidImageReference } = require('../utils/imageValidation');

function validImageReference(value) {
    return !value || isValidImageReference(value);
}

function buildDeliveryAssessment({ expectedDeliveryDate, deliveredAt = new Date(), quality = 'unknown', notes = '' } = {}) {
    if (!['unknown', 'acceptable', 'issues'].includes(quality)) throw Object.assign(new Error('Delivery quality must be unknown, acceptable, or issues'), { status: 400 });
    const expected = expectedDeliveryDate ? new Date(expectedDeliveryDate) : null;
    const delivered = new Date(deliveredAt);
    if ((expectedDeliveryDate && !Number.isFinite(expected.getTime())) || !Number.isFinite(delivered.getTime())) throw Object.assign(new Error('Delivery dates are invalid'), { status: 400 });
    if (String(notes).length > 1000) throw Object.assign(new Error('Delivery quality notes cannot exceed 1,000 characters'), { status: 400 });
    return { deliveredAt: delivered, deliveryStatus: expected && delivered > expected ? 'late' : 'delivered', deliveryQuality: quality, deliveryQualityNotes: String(notes || '').trim() };
}

function resolvePurchaseBranch(user, warehouse) {
    const destinationBranch = warehouse?.branch;
    if (!destinationBranch) throw Object.assign(new Error('The selected warehouse is not assigned to a branch'), { status: 400 });
    if (user.role !== 'employer') {
        if (!user.branch) throw Object.assign(new Error('Your employee account must be assigned to a branch before recording purchases'), { status: 403 });
        const centralServesUser = warehouse.isCentral && (warehouse.servedBranches || []).some(branch => String(branch?._id || branch) === String(user.branch));
        if (String(user.branch) !== String(destinationBranch) && !centralServesUser) throw Object.assign(new Error('You can only record purchases for a warehouse in your assigned branch or a central warehouse that serves it'), { status: 403 });
    }
    return destinationBranch;
}

// ============================================================
// List pre-records
// ============================================================
async function listPreRecords(req) {
    const { status, page = 1, limit = 20, startDate, endDate } = req.query;
    const skip = (parseInt(page) - 1) * parseInt(limit);

    const query = { company: req.user.company };
    if (req.user.role !== 'employer') query.branch = req.user.branch;
    else if (req.branch) query.branch = req.branch;

    // Shop buyer sees only own
    if (req.user.activeRoles?.includes('shop_buyer') && !req.user.activeRoles?.includes('manager')) {
        query.buyer = req.user._id;
    }

    if (status) query.status = status;
    if (startDate || endDate) {
        query.createdAt = {};
        if (startDate) query.createdAt.$gte = new Date(startDate);
        if (endDate) query.createdAt.$lte = new Date(endDate);
    }

    const preRecords = await PreRecord.find(query)
        .populate('buyer', 'firstName lastName')
        .populate('warehouse', 'name code')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit));

    const total = await PreRecord.countDocuments(query);

    const viewerRole = req.user.role === 'employer' ? 'employer' : (req.user.activeRoles?.includes('manager') ? 'manager' : (req.user.activeRoles?.includes('stock') ? (req.user.isMainStock ? 'stock_main' : 'stock_assist') : (req.user.activeRoles?.includes('cashier') ? 'cashier' : 'shop_buyer')));

    return {
        preRecords: preRecords.map(p => p.toPublicJSON(viewerRole)),
        total,
        page: parseInt(page),
        pages: Math.ceil(total / parseInt(limit))
    };
}

// ============================================================
// Get single
// ============================================================
async function getPreRecord(req, id) {
    const pr = await PreRecord.findOne({ _id: id, company: req.user.company })
        .populate('buyer', 'firstName lastName')
        .populate('warehouse', 'name code');

    if (!pr) throw { status: 404, message: 'Pre-record not found' };

    // Buyer can only see own
    if (req.user.activeRoles?.includes('shop_buyer') && !req.user.activeRoles?.includes('manager')) {
        if (pr.buyer.toString() !== req.user._id.toString()) {
            throw { status: 403, message: 'Not authorized' };
        }
    }

    const viewerRole = req.user.role === 'employer' ? 'employer' : (req.user.activeRoles?.includes('manager') ? 'manager' : (req.user.activeRoles?.includes('stock') ? (req.user.isMainStock ? 'stock_main' : 'stock_assist') : (req.user.activeRoles?.includes('cashier') ? 'cashier' : 'shop_buyer')));
    return pr.toPublicJSON(viewerRole);
}

// ============================================================
// Create pre-record (Shop buyer only)
// ============================================================
async function createPreRecord(req, data) {
    const {
        items, warehouseId, receiptImageUrl, supplier,
        purchaseDate, expectedDeliveryDate, notes
    } = data;

    if (!items || !Array.isArray(items) || items.length === 0) {
        throw { status: 400, message: 'At least one item required' };
    }

    if (!receiptImageUrl) {
        throw { status: 400, message: 'Receipt image is required' };
    }
    if (!validImageReference(receiptImageUrl)) {
        throw { status: 400, message: 'Receipt image must be an HTTPS link or JPEG/PNG/WebP file under 5 MB' };
    }

    if (!warehouseId) {
        throw { status: 400, message: 'Warehouse required' };
    }

    const expectedDate = expectedDeliveryDate ? new Date(expectedDeliveryDate) : null;
    if (expectedDeliveryDate && !Number.isFinite(expectedDate.getTime())) throw { status: 400, message: 'Expected delivery date is invalid' };

    // Validate warehouse
    const wh = await Warehouse.findOne({
        _id: warehouseId,
        company: req.user.company,
        isActive: true
    });
    if (!wh) throw { status: 404, message: 'Warehouse not found or inactive' };
    const purchaseBranch = resolvePurchaseBranch(req.user, wh);

    // Validate items. Product images are intentionally not accepted from buyers.
    const processedItems = [];
    for (const [idx, item] of items.entries()) {
        if (!item.itemName) throw { status: 400, message: `Item ${idx + 1}: name required` };
        const cartons = item.cartons !== undefined && item.cartons !== '' ? parseFloat(item.cartons) : null;
        const quantityPerCarton = item.quantityPerCarton !== undefined && item.quantityPerCarton !== '' ? parseFloat(item.quantityPerCarton) : null;
        const cartonPrice = item.cartonPrice !== undefined && item.cartonPrice !== '' ? parseFloat(item.cartonPrice) : null;
        const rawQuantity = parseFloat(item.quantity);
        const quantity = cartons ? cartons * quantityPerCarton : rawQuantity;
        if (!quantity || quantity <= 0 || (cartons && (!quantityPerCarton || quantityPerCarton <= 0))) {
            throw { status: 400, message: `Item ${idx + 1}: quantity must be > 0` };
        }
        const unitCost = cartons ? (cartonPrice === null || cartonPrice < 0 ? NaN : cartonPrice / quantityPerCarton) : parseFloat(item.unitCost);
        if (!Number.isFinite(unitCost) || unitCost < 0) {
            throw { status: 400, message: `Item ${idx + 1}: unit cost required` };
        }
        const itemCode = String(item.itemCode || await nextNamedCode(Inventory, 'itemCode', req.user.company, 'inventory', item.itemName, 'ITM')).toUpperCase();
        if (processedItems.some(existing => existing.itemCode === itemCode)) throw { status: 400, message: `Item code '${itemCode}' appears more than once in this purchase` };
        processedItems.push({
            itemCode,
            itemName: item.itemName,
            category: item.category || 'other',
            unit: item.unit || 'pieces',
            quantity,
            cartons: cartons || null,
            quantityPerCarton: quantityPerCarton || null,
            cartonPrice: cartonPrice === null ? null : cartonPrice,
            unitCost,
            // Buyers report purchase costs; the employer or manager sets selling prices.
            sellingPrice: 0,
            totalCost: quantity * unitCost,
            imageUrl: null
        });
    }

    const preRecord = new PreRecord({
        preRecordId: await nextSequentialCode(PreRecord, 'preRecordId', req.user.company, 'pre-record', 'PUR', 4),
        company: req.user.company,
        branch: purchaseBranch,
        warehouse: wh._id,
        buyer: req.user._id,
        buyerName: `${req.user.firstName} ${req.user.lastName}`,
        items: processedItems,
        receiptImageUrl,
        supplier: supplier || {},
        purchaseDate: purchaseDate ? new Date(purchaseDate) : new Date(),
        expectedDeliveryDate: expectedDate,
        deliveryStatus: expectedDate ? 'scheduled' : 'not_scheduled',
        notes: notes || '',
        status: 'pending'
    });

    await preRecord.save();

    await auditHelper.log(req, {
        action: 'PRE_RECORD_CREATE',
        entityType: 'PreRecord',
        entityId: preRecord._id,
        entityName: preRecord.preRecordId,
        changes: { after: { totalItems: preRecord.totalItems, totalCost: preRecord.totalCost } }
    });

    return preRecord.toPublicJSON('shop_buyer');
}

// Direct warehouse delivery: create the same auditable purchase record, then
// confirm it immediately so stock is available without waiting for purchase
// confirmation. The receipt remains visible to cashier users for verification.
async function createDirectStockEntry(req, data) {
    const record = await createPreRecord(req, data);
    const created = await PreRecord.findOne({ _id: record._id, company: req.user.company });
    if (!created) throw { status: 404, message: 'Direct stock entry could not be created' };
    created.entryType = 'direct_stock';
    created.status = 'pending';
    await created.save();
    return confirmPreRecord(req, created._id, { notes: 'Direct warehouse stock entry; receipt sent to cashier', deliveryQuality: 'acceptable', deliveryQualityNotes: 'Received directly into warehouse', itemImages: [] });
}

// ============================================================
// Update pre-record (buyer only, before confirm)
// ============================================================
async function updatePreRecord(req, id, data) {
    const pr = await PreRecord.findOne({ _id: id, company: req.user.company });
    if (!pr) throw { status: 404, message: 'Pre-record not found' };

    if (pr.buyer.toString() !== req.user._id.toString()) {
        throw { status: 403, message: 'Only the original buyer can edit' };
    }

    if (pr.status !== 'pending') {
        throw { status: 400, message: `Cannot edit: status is '${pr.status}'` };
    }

    if (data.items && Array.isArray(data.items)) {
        if (!data.items.length) throw { status: 400, message: 'At least one item required' };
        const updatedItems = [];
        for (const [idx, item] of data.items.entries()) {
            if (!item.itemName) throw { status: 400, message: `Item ${idx + 1}: name required` };
            const cartons = item.cartons !== undefined && item.cartons !== '' ? Number(item.cartons) : null;
            const quantityPerCarton = item.quantityPerCarton !== undefined && item.quantityPerCarton !== '' ? Number(item.quantityPerCarton) : null;
            const cartonPrice = item.cartonPrice !== undefined && item.cartonPrice !== '' ? Number(item.cartonPrice) : null;
            const quantity = cartons !== null ? cartons * quantityPerCarton : Number(item.quantity);
            const unitCost = cartons !== null ? cartonPrice / quantityPerCarton : Number(item.unitCost);
            if (!Number.isFinite(quantity) || quantity <= 0 || (cartons !== null && (!Number.isFinite(cartons) || cartons <= 0 || !Number.isFinite(quantityPerCarton) || quantityPerCarton <= 0))) {
                throw { status: 400, message: `Item ${idx + 1}: quantity must be greater than zero` };
            }
            if (!Number.isFinite(unitCost) || unitCost < 0 || (cartons !== null && (!Number.isFinite(cartonPrice) || cartonPrice < 0))) {
                throw { status: 400, message: `Item ${idx + 1}: enter a valid purchase cost` };
            }
            const itemCode = String(item.itemCode || await nextNamedCode(Inventory, 'itemCode', req.user.company, 'inventory', item.itemName, 'ITM')).toUpperCase();
            if (updatedItems.some(existing => existing.itemCode === itemCode)) throw { status: 400, message: `Item code '${itemCode}' appears more than once in this purchase` };
            updatedItems.push({
                itemCode,
                itemName: item.itemName,
                category: item.category || 'other',
                unit: item.unit || 'pieces',
                quantity,
                cartons: cartons || null,
                quantityPerCarton: quantityPerCarton || null,
                cartonPrice,
                unitCost,
                sellingPrice: 0,
                totalCost: quantity * unitCost,
                imageUrl: null
            });
        }
        pr.items = updatedItems;
    }
    if (data.receiptImageUrl) {
        if (!validImageReference(data.receiptImageUrl)) throw { status: 400, message: 'Receipt image must be an HTTPS link or JPEG/PNG/WebP file under 5 MB' };
        pr.receiptImageUrl = data.receiptImageUrl;
    }
    if (data.supplier) pr.supplier = data.supplier;
    if (data.notes !== undefined) pr.notes = data.notes;
    if (data.purchaseDate) pr.purchaseDate = new Date(data.purchaseDate);
    if (data.expectedDeliveryDate !== undefined) {
        const expectedDate = data.expectedDeliveryDate ? new Date(data.expectedDeliveryDate) : null;
        if (data.expectedDeliveryDate && !Number.isFinite(expectedDate.getTime())) throw { status: 400, message: 'Expected delivery date is invalid' };
        pr.expectedDeliveryDate = expectedDate;
        pr.deliveryStatus = expectedDate ? 'scheduled' : 'not_scheduled';
    }

    // Recalculate totals (pre-validate hook does this)
    await pr.save();

    await auditHelper.log(req, {
        action: 'UPDATE',
        entityType: 'PreRecord',
        entityId: pr._id,
        entityName: pr.preRecordId
    });

    return pr.toPublicJSON('shop_buyer');
}

// ============================================================
// Confirm (Stock only) — adds to inventory
// ============================================================
async function confirmPreRecord(req, id, { notes = '', itemImages = [], deliveryQuality = 'unknown', deliveryQualityNotes = '' } = {}) {
    const pr = await PreRecord.findOne({ _id: id, company: req.user.company });
    if (!pr) throw { status: 404, message: 'Pre-record not found' };

    if (pr.status !== 'pending') {
        throw { status: 400, message: `Cannot confirm: status is '${pr.status}'` };
    }
    if (!Array.isArray(itemImages)) throw { status: 400, message: 'Item images must be a list' };
    if (!['unknown', 'acceptable', 'issues'].includes(deliveryQuality)) throw { status: 400, message: 'Delivery quality must be unknown, acceptable, or issues' };
    if (String(deliveryQualityNotes).length > 1000) throw { status: 400, message: 'Delivery quality notes cannot exceed 1,000 characters' };
    if (itemImages.length > 8) throw { status: 400, message: 'At most eight item photos can be submitted per confirmation' };
    const imageByIndex = new Map();
    for (const image of itemImages) {
        const index = Number(image?.index);
        if (!Number.isInteger(index) || index < 0 || index >= pr.items.length || imageByIndex.has(index) || !image?.imageUrl || !validImageReference(image.imageUrl)) {
            throw { status: 400, message: 'Each item photo must match an item and be a valid JPEG/PNG/WebP image under 5 MB' };
        }
        imageByIndex.set(index, image.imageUrl);
    }

    // Stock must be in same branch as warehouse
    if (req.user.role !== 'employer') {
        const wh = await Warehouse.findById(pr.warehouse).select('branch');
        if (!wh || wh.branch.toString() !== req.user.branch.toString()) {
            throw { status: 403, message: 'You can only confirm pre-records for your branch' };
        }
    }

    const claim = await PreRecord.findOneAndUpdate(
        { _id: pr._id, company: req.user.company, status: 'pending' },
        { $set: { status: 'confirming' } },
        { new: true }
    );
    if (!claim) throw { status: 409, message: 'This purchase is already being confirmed or has been processed' };

    try {
    // Add each item to inventory. Movement references make retries safe.
    for (const [index, item] of pr.items.entries()) {
        const imageUrl = imageByIndex.get(index) || item.imageUrl || null;
        let inv = await Inventory.findOne({
            warehouse: pr.warehouse,
            itemCode: item.itemCode
        });

        if (inv) {
            if (item.quantityPerCarton) inv.quantityPerCarton = item.quantityPerCarton;
            if (item.cartonPrice !== null && item.cartonPrice !== undefined) inv.cartonPrice = item.cartonPrice;
            if (imageUrl && !inv.images?.includes(imageUrl)) inv.images = [...(inv.images || []), imageUrl].slice(0, 5);
            const alreadyAdded = inv.movements?.some(movement => movement.reference === pr.preRecordId && movement.type === 'in');
            if (!alreadyAdded) {
                const previousQuantity = inv.quantity;
                const newQuantity = previousQuantity + item.quantity;
                if (newQuantity > 0) inv.unitCost = ((previousQuantity * inv.unitCost) + (item.quantity * item.unitCost)) / newQuantity;
                inv.recordMovement({ type: 'in', quantity: item.quantity, reason: `${pr.entryType === 'direct_stock' ? 'Direct stock entry' : 'Pre-record'} ${pr.preRecordId} confirmed`, reference: pr.preRecordId, performedBy: req.user._id, performedByName: `${req.user.firstName} ${req.user.lastName}` });
            }
            await inv.save();
        } else {
            // Create new inventory entry
            inv = new Inventory({
                company: pr.company,
                branch: pr.branch,
                warehouse: pr.warehouse,
                itemCode: item.itemCode,
                name: item.itemName,
                category: item.category,
                unit: item.unit,
                quantity: 0,
                unitCost: item.unitCost,
                sellingPrice: item.sellingPrice || 0,
                quantityPerCarton: item.quantityPerCarton,
                cartonPrice: item.cartonPrice,
                images: imageUrl ? [imageUrl] : [],
                createdBy: req.user._id
            });
            inv.recordMovement({
                type: 'in',
                quantity: item.quantity,
                reason: `${pr.entryType === 'direct_stock' ? 'Direct stock entry' : 'Pre-record'} ${pr.preRecordId} confirmed`,
                reference: pr.preRecordId,
                performedBy: req.user._id,
                performedByName: `${req.user.firstName} ${req.user.lastName}`
            });
            await inv.save();
        }
        if (imageUrl) item.imageUrl = imageUrl;
    }

    pr.confirm(req.user, notes || '');
    Object.assign(pr, buildDeliveryAssessment({ expectedDeliveryDate: pr.expectedDeliveryDate, deliveredAt: pr.confirmation.confirmedAt || new Date(), quality: deliveryQuality, notes: deliveryQualityNotes }));
    pr.deliveryReviewedBy = req.user._id;
    await pr.save();
    } catch (error) {
        await PreRecord.findOneAndUpdate({ _id: pr._id, company: req.user.company, status: 'confirming' }, { $set: { status: 'pending' } }, { new: true });
        throw error;
    }

    await auditHelper.log(req, {
        action: 'PRE_RECORD_CONFIRM',
        entityType: 'PreRecord',
        entityId: pr._id,
        entityName: pr.preRecordId
    });

    // A confirmed purchase is a cash expense on the purchase date. The
    // reference check keeps retries from recording the same expense twice.
    const existingExpense = await AccountingEntry.findOne({ company: pr.company, reference: pr.preRecordId, type: 'expense' });
    if (!existingExpense && Number(pr.totalCost) > 0) {
        const expense = await AccountingEntry.create({ company: pr.company, branch: pr.branch, type: 'expense', category: 'inventory_purchase', description: `Purchase ${pr.preRecordId}`, amount: Number(pr.totalCost), date: pr.purchaseDate || new Date(), reference: pr.preRecordId, counterparty: pr.supplier?.name || '', createdBy: req.user._id, status: 'approved', approvedBy: req.user._id, approvedAt: new Date() });
        await ledgerService.postAccountingEntry(expense, req.user._id);
    }

    return pr.toPublicJSON('shop_buyer');
}

// ============================================================
// Reject (Stock only)
// ============================================================
async function rejectPreRecord(req, id, reason) {
    const pr = await PreRecord.findOne({ _id: id, company: req.user.company });
    if (!pr) throw { status: 404, message: 'Pre-record not found' };

    if (pr.status !== 'pending') {
        throw { status: 400, message: `Cannot reject: status is '${pr.status}'` };
    }

    if (!reason) throw { status: 400, message: 'Rejection reason required' };

    pr.reject(req.user, reason);
    await pr.save();

    await auditHelper.log(req, {
        action: 'PRE_RECORD_REJECT',
        entityType: 'PreRecord',
        entityId: pr._id,
        entityName: pr.preRecordId,
        severity: 'warning'
    });

    return pr.toPublicJSON('shop_buyer');
}

async function cancelPreRecord(req, id) {
    const pr = await PreRecord.findOne({ _id: id, company: req.user.company, buyer: req.user._id });
    if (!pr) throw { status: 404, message: 'Pending purchase not found' };
    if (pr.status !== 'pending') throw { status: 400, message: `Cannot cancel: status is '${pr.status}'` };
    pr.cancel();
    await pr.save();
    await auditHelper.log(req, { action: 'PRE_RECORD_CANCEL', entityType: 'PreRecord', entityId: pr._id, entityName: pr.preRecordId, severity: 'warning' });
    return pr.toPublicJSON('shop_buyer');
}

async function releaseStaleConfirmations(maxAgeMs = 60 * 60 * 1000) {
    const PreRecord = require('../models/PreRecord');
    const cutoff = new Date(Date.now() - maxAgeMs);
    const stale = await PreRecord.find({ status: 'confirming', updatedAt: { $lt: cutoff } }).limit(100);
    for (const record of stale) {
        record.status = 'pending';
        await record.save();
    }
    return stale.length;
}

module.exports = { listPreRecords, getPreRecord, createPreRecord, createDirectStockEntry, updatePreRecord, confirmPreRecord, rejectPreRecord, cancelPreRecord, releaseStaleConfirmations, resolvePurchaseBranch, buildDeliveryAssessment };
