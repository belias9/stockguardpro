/**
 * Inventory Routes
 * Stock personnel and employer can add/edit/adjust.
 */
const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const { protect, authorizeFunction, authorizeTask, authorizeMainStock } = require('../../../middleware/auth');
const inventoryService = require('../../../services/inventoryService');
const Warehouse = require('../../../models/Warehouse');
const Store = require('../../../models/Store');
const ManagementApproval = require('../../../models/ManagementApproval');

router.use(protect);

const validate = (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
        return res.status(400).json({ success: false, error: errors.array()[0].msg, fields: errors.array() });
    }
    next();
};

// GET /api/inventory
router.get('/', authorizeTask('inventory.adjust', 'receipts.create', 'stock', 'manager', 'sales', 'shop_buyer', 'cashier', 'none'), async (req, res, next) => {
    try { res.json({ success: true, ...(await inventoryService.listInventory(req)) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

// GET /api/inventory/low-stock
router.get('/low-stock', authorizeTask('inventory.adjust', 'stock', 'manager', 'sales', 'shop_buyer', 'cashier', 'none'), async (req, res, next) => {
    try { res.json({ success: true, ...(await inventoryService.getLowStock(req)) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

// GET /api/inventory/stock-log — append-only warehouse movement history
router.get('/stock-log', authorizeFunction('stock', 'manager'), async (req, res, next) => {
    try {
        const Inventory = require('../../../models/Inventory');
        const match = { company: req.user.company, locationType: 'warehouse' };
        if (req.user.role !== 'employer') match.branch = req.user.branch;
        else if (req.branch) match.branch = req.branch;
        if (req.user.role !== 'employer' && (req.user.activeRoles?.includes('stock') || req.user.activeRoles?.includes('main_stock'))) {
            match.warehouse = { $in: req.user.assignedWarehouses || [] };
        }
        if (req.query.warehouseId) match.warehouse = req.query.warehouseId;
        const pipeline = [{ $match: match }, { $unwind: '$movements' }];
        if (req.query.date) {
            const start = new Date(req.query.date); start.setHours(0, 0, 0, 0);
            const end = new Date(start); end.setDate(end.getDate() + 1);
            pipeline.push({ $match: { 'movements.timestamp': { $gte: start, $lt: end } } });
        }
        pipeline.push({ $lookup: { from: 'warehouses', localField: 'warehouse', foreignField: '_id', as: 'warehouseInfo' } }, { $unwind: { path: '$warehouseInfo', preserveNullAndEmptyArrays: true } }, { $sort: { 'movements.timestamp': -1 } }, { $limit: 1000 }, { $project: { _id: 0, itemCode: 1, itemName: '$name', unit: 1, branch: 1, warehouse: 1, warehouseName: '$warehouseInfo.name', movement: '$movements' } });
        let rows = await Inventory.aggregate(pipeline);
        if (req.user.role !== 'employer' && req.user.activeRoles?.includes('manager')) {
            const InventoryAudit = require('../../../models/InventoryAudit');
            const activeEmployerAudits = await InventoryAudit.find({ company: req.user.company, status: 'in_progress', startedByRole: 'employer', ...(req.user.branch ? { branch: req.user.branch } : {}) }).select('warehouse').lean();
            const blurredWarehouses = new Set(activeEmployerAudits.map(audit => String(audit.warehouse)));
            rows = rows.map(row => blurredWarehouses.has(String(row.warehouse)) ? { ...row, movement: { ...row.movement, quantity: null, previousQuantity: null, newQuantity: null } } : row);
        }
        res.json({ success: true, rows });
    } catch (err) { next(err); }
});

router.get('/export.:format', authorizeFunction('stock', 'manager'), async (req, res, next) => {
    try {
        if (!['csv', 'pdf'].includes(req.params.format)) return res.status(400).json({ success: false, error: 'Export format must be csv or pdf' });
        const items = await inventoryService.exportInventory(req);
        const rows = items.map(item => ({ code: item.itemCode || '', name: item.name || '', category: item.category || '', unit: item.unit || '', quantity: item.quantity ?? 0, cost: item.unitCost ?? '', selling: item.sellingPrice ?? '', location: item.locationType === 'store' ? `Store: ${item.store?.name || ''}` : `Warehouse: ${item.warehouse?.name || ''}`, branch: item.branch?.name || '' }));
        if (req.params.format === 'csv') {
            const escape = value => `"${String(value ?? '').replace(/"/g, '""')}"`;
            const csv = [['Code', 'Name', 'Category', 'Unit', 'Quantity', 'Cost', 'Selling price', 'Location', 'Branch'], ...rows.map(row => Object.values(row))].map(row => row.map(escape).join(',')).join('\r\n');
            res.setHeader('Content-Type', 'text/csv; charset=utf-8'); res.setHeader('Content-Disposition', 'attachment; filename="stockguardpro-inventory.csv"'); return res.send(csv);
        }
        const PDFDocument = require('pdfkit');
        const doc = new PDFDocument({ margin: 36, size: 'A4', layout: 'landscape' });
        res.setHeader('Content-Type', 'application/pdf'); res.setHeader('Content-Disposition', 'attachment; filename="stockguardpro-inventory.pdf"'); doc.pipe(res);
        doc.fontSize(16).text('StockGuardPro — Current Inventory', { align: 'center' }).moveDown();
        doc.fontSize(8).text(`Generated: ${new Date().toLocaleString()}`).moveDown();
        rows.forEach(row => doc.text(`${row.code} | ${row.name} | ${row.category} | ${row.quantity} ${row.unit} | Cost: ${row.cost} | Sale: ${row.selling} | ${row.location} | ${row.branch}`));
        doc.end();
    } catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.get('/:id/transfer-details', authorizeTask('inventory.adjust', 'stock', 'manager', 'sales', 'cashier', 'none'), async (req, res, next) => {
    try { res.json({ success: true, ...(await inventoryService.getTransferDetails(req, req.params.id)) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.get('/options', authorizeFunction('stock', 'manager'), async (req, res, next) => {
    try {
        const scope = { company: req.user.company, isActive: true };
        const selectedBranch = req.branch || (req.user.role === 'employer' ? null : req.user.branch);
        if (selectedBranch) scope.$or = [{ branch: selectedBranch }, { isCentral: true, servedBranches: selectedBranch }];
        if (req.user.role !== 'employer' && (req.user.activeRoles?.includes('stock') || req.user.activeRoles?.includes('main_stock'))) {
            scope._id = { $in: (req.user.assignedWarehouses || []) };
        }
        const warehouses = await Warehouse.find(scope).populate('branch', 'name code').populate('servedBranches', 'name code').select('_id name code branch isCentral servedBranches').sort({ name: 1 });
        const stores = await Store.find(scope).select('_id name code branch').sort({ name: 1 });
        res.json({ success: true, warehouses, stores });
    } catch (err) { next(err); }
});

router.get('/store-options', authorizeTask('receipts.create', 'sales', 'manager'), async (req, res, next) => {
    try {
        const scope = { company: req.user.company, isActive: true };
        if (req.query.branchId) {
            const Branch = require('../../../models/Branch');
            const branch = await Branch.findOne({ _id: req.query.branchId, company: req.user.company, isActive: true }).select('_id').lean();
            if (!branch) return res.status(400).json({ success: false, error: 'Selected branch is not active' });
            scope.branch = branch._id;
        } else if (req.user.role !== 'employer') scope.branch = req.user.branch;
        const stores = await Store.find(scope).select('_id name code branch').sort({ name: 1 });
        res.json({ success: true, stores });
    } catch (err) { next(err); }
});

// GET /api/inventory/:id
router.get('/:id', authorizeTask('inventory.adjust', 'stock', 'manager', 'sales', 'shop_buyer', 'cashier', 'none'), async (req, res, next) => {
    try { res.json({ success: true, item: await inventoryService.getItem(req, req.params.id) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

// POST /api/inventory
router.post('/', authorizeFunction('stock', 'manager'), authorizeMainStock, [
    body('warehouseId').optional().isMongoId(),
    body('storeId').optional().isMongoId(),
    body('itemCode').optional().trim(),
    body('name').trim().notEmpty().withMessage('Name required'),
    body('category').trim().notEmpty().withMessage('Category required'),
    body('unit').trim().notEmpty().withMessage('Unit required'),
    body('unitCost').optional().isNumeric().withMessage('Unit cost must be numeric')
], validate, async (req, res, next) => {
    try { res.status(201).json({ success: true, item: await inventoryService.createItem(req, req.body) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.post('/import', authorizeFunction('stock', 'manager'), authorizeMainStock, async (req, res, next) => {
    try { res.status(201).json({ success: true, ...(await inventoryService.importItems(req, req.body)) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

// PUT /api/inventory/:id
router.put('/:id', authorizeFunction('stock', 'manager'), authorizeMainStock, async (req, res, next) => {
    try { res.json({ success: true, item: await inventoryService.updateItem(req, req.params.id, req.body) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

// Managers and Employers may change the selling price without receiving stock-entry permissions.
router.patch('/:id/selling-price', authorizeFunction('manager'), [body('sellingPrice').isFloat({ min: 0 }).withMessage('Selling price must be zero or more')], validate, async (req, res, next) => {
    try { res.json({ success: true, item: await inventoryService.setSellingPrice(req, req.params.id, req.body.sellingPrice) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

// POST /api/inventory/:id/adjust
router.post('/:id/adjust', authorizeTask('inventory.adjust', 'stock', 'manager'), authorizeMainStock, [
    body('adjustment').isNumeric().withMessage('Adjustment must be numeric'),
    body('reason').trim().notEmpty().withMessage('Reason required')
], validate, async (req, res, next) => {
    try {
        if (req.user.role !== 'employer') {
            const Inventory = require('../../../models/Inventory');
            const item = await Inventory.findOne({ _id: req.params.id, company: req.user.company, isActive: true }).select('branch name');
            if (!item) return res.status(404).json({ success: false, error: 'Item not found' });
            if (String(item.branch) !== String(req.user.branch)) return res.status(403).json({ success: false, error: 'Not authorized for this branch' });
            const approval = await ManagementApproval.create({ company: req.user.company, branch: item.branch, type: 'stock_adjustment', targetUser: req.user._id, requestedBy: req.user._id, payload: { inventoryId: req.params.id, ...req.body } });
            return res.status(202).json({ success: true, pendingApproval: true, approval, message: 'Stock adjustment submitted for approval.' });
        }
        res.json({ success: true, ...(await inventoryService.adjustStock(req, req.params.id, req.body)) });
    }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

// DELETE /api/inventory/:id
router.delete('/:id', authorizeFunction('stock', 'manager'), authorizeMainStock, async (req, res, next) => {
    try { res.json({ success: true, ...(await inventoryService.deactivateItem(req, req.params.id)) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

module.exports = router;
