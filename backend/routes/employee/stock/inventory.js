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
const Branch = require('../../../models/Branch');
const Store = require('../../../models/Store');
const ManagementApproval = require('../../../models/ManagementApproval');
const Company = require('../../../models/company');
const Customization = require('../../../models/Customization');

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
        else if (req.query.branchId) {
            const branch = await Branch.findOne({ _id: req.query.branchId, company: req.user.company, isDeleted: { $ne: true } }).select('_id').lean();
            if (!branch) return res.status(404).json({ success: false, error: 'Branch not found' });
            match.branch = branch._id;
        } else if (req.query.allBranches !== 'true' && req.branch) match.branch = req.branch;
        if (req.user.role !== 'employer' && (req.user.activeRoles?.includes('stock') || req.user.activeRoles?.includes('main_stock'))) {
            match.warehouse = { $in: req.user.assignedWarehouses || [] };
        }
        if (req.query.warehouseId) {
            const warehouse = await Warehouse.findOne({ _id: req.query.warehouseId, company: req.user.company, isDeleted: { $ne: true } }).select('_id branch isCentral servedBranches').lean();
            if (!warehouse) return res.status(404).json({ success: false, error: 'Warehouse not found' });
            if (req.user.role !== 'employer') {
                const permittedBranch = String(warehouse.branch) === String(req.user.branch) || (warehouse.isCentral && (warehouse.servedBranches || []).some(id => String(id) === String(req.user.branch)));
                if (!permittedBranch) return res.status(403).json({ success: false, error: 'Warehouse is outside your branch access' });
                if ((req.user.activeRoles?.includes('stock') || req.user.activeRoles?.includes('main_stock')) && !(req.user.assignedWarehouses || []).some(id => String(id) === String(warehouse._id))) return res.status(403).json({ success: false, error: 'Warehouse is not assigned to you' });
            }
            if (req.user.role === 'employer' && match.branch && String(warehouse.branch) !== String(match.branch)) return res.status(400).json({ success: false, error: 'Choose a warehouse in the selected branch' });
            match.warehouse = warehouse._id;
        }
        const pipeline = [{ $match: match }, { $unwind: '$movements' }];
        if (req.query.date) {
            const start = new Date(req.query.date); start.setHours(0, 0, 0, 0);
            const end = new Date(start); end.setDate(end.getDate() + 1);
            pipeline.push({ $match: { 'movements.timestamp': { $gte: start, $lt: end } } });
        }
        pipeline.push(
            { $lookup: { from: 'warehouses', localField: 'warehouse', foreignField: '_id', as: 'warehouseInfo' } },
            { $unwind: { path: '$warehouseInfo', preserveNullAndEmptyArrays: true } },
            { $lookup: { from: 'withdrawals', let: { companyId: '$company', reference: '$movements.reference' }, pipeline: [{ $match: { $expr: { $and: [{ $eq: ['$company', '$$companyId'] }, { $eq: ['$withdrawalId', '$$reference'] }] } } }, { $project: { 'dispatch.collectorName': 1, 'dispatch.collectorEmployeeId': 1 } }], as: 'withdrawalInfo' } },
            { $sort: { 'movements.timestamp': -1 } },
            { $limit: 1000 },
            { $project: { _id: 0, itemCode: 1, itemName: '$name', unit: 1, branch: 1, warehouse: 1, warehouseName: '$warehouseInfo.name', collectorName: { $ifNull: [{ $arrayElemAt: ['$withdrawalInfo.dispatch.collectorName', 0] }, ''] }, collectorEmployeeId: { $ifNull: [{ $arrayElemAt: ['$withdrawalInfo.dispatch.collectorEmployeeId', 0] }, ''] }, movement: '$movements' } }
        );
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

function csvCell(value) { return `"${String(value ?? '').replace(/"/g, '""')}"`; }

function drawInventoryTable(doc, rows) {
    const columns = [
        { title: 'Code', key: 'code', width: 62 }, { title: 'Item', key: 'name', width: 130 },
        { title: 'Category', key: 'category', width: 72 }, { title: 'Unit', key: 'unit', width: 42 },
        { title: 'Qty', key: 'quantity', width: 48 }, { title: 'Cost', key: 'cost', width: 62 },
        { title: 'Selling', key: 'selling', width: 62 }, { title: 'Location', key: 'location', width: 110 },
        { title: 'Branch', key: 'branch', width: 82 }
    ];
    const left = doc.page.margins.left;
    const rowPadding = 4;
    const rowHeight = row => Math.max(20, ...columns.map(column => doc.heightOfString(String(row[column.key] ?? ''), { width: column.width - rowPadding * 2 }))) + rowPadding * 2;
    const drawRowHeader = () => drawRow({}, true);
    const drawRow = (row, header = false) => {
        const height = header ? 24 : rowHeight(row);
        if (doc.y + height > doc.page.height - doc.page.margins.bottom) { doc.addPage(); drawRowHeader(); }
        const y = doc.y;
        let x = left;
        columns.forEach(column => {
            doc.rect(x, y, column.width, height).fillAndStroke(header ? '#e9eef5' : '#ffffff', '#9aa7b8');
            doc.fillColor('#172334').fontSize(7).font(header ? 'Helvetica-Bold' : 'Helvetica').text(String(header ? column.title : row[column.key] ?? ''), x + rowPadding, y + rowPadding, { width: column.width - rowPadding * 2, height: height - rowPadding * 2, ellipsis: true });
            x += column.width;
        });
        doc.y = y + height;
    };
    drawRowHeader();
    rows.forEach(row => drawRow(row));
}

router.get('/export.:format', authorizeFunction('stock', 'manager'), async (req, res, next) => {
    try {
        if (!['csv', 'pdf'].includes(req.params.format)) return res.status(400).json({ success: false, error: 'Export format must be csv or pdf' });
        const items = await inventoryService.exportInventory(req);
        const rows = items.map(item => ({ code: item.itemCode || '', name: item.name || '', category: item.category || '', unit: item.unit || '', quantity: item.quantity ?? 0, cost: item.unitCost ?? '', selling: item.sellingPrice ?? '', location: item.locationType === 'store' ? `Store: ${item.store?.name || ''}` : `Warehouse: ${item.warehouse?.name || ''}`, branch: item.branch?.name || '' }));
        const company = await Company.findById(req.user.company).select('name').lean();
        const branchName = rows[0]?.branch || 'All branches';
        const warehouseName = req.query.warehouseId ? (rows[0]?.location?.replace(/^Warehouse:\s*/i, '') || 'Selected warehouse') : 'All warehouses';
        const title = warehouseName === 'All warehouses' ? 'Company inventory' : `Inventory — ${warehouseName}`;
        const generated = new Date().toISOString();
        if (req.params.format === 'csv') {
            const metadata = [['Company', company?.name || 'StockGuardPro'], ['Title', title], ['Branch', branchName], ['Warehouse', warehouseName], ['Generated', generated], []];
            const csv = [...metadata, ['Code', 'Name', 'Category', 'Unit', 'Quantity', 'Cost', 'Selling price', 'Location', 'Branch'], ...rows.map(row => Object.values(row))].map(row => row.map(csvCell).join(',')).join('\r\n');
            res.setHeader('Content-Type', 'text/csv; charset=utf-8'); res.setHeader('Content-Disposition', 'attachment; filename="stockguardpro-inventory.csv"'); return res.send(csv);
        }
        const PDFDocument = require('pdfkit');
        const doc = new PDFDocument({ margin: 36, size: 'A4', layout: 'landscape' });
        res.setHeader('Content-Type', 'application/pdf'); res.setHeader('Content-Disposition', 'attachment; filename="stockguardpro-inventory.pdf"'); doc.pipe(res);
        doc.fontSize(16).font('Helvetica-Bold').text(company?.name || 'StockGuardPro', { align: 'center' });
        doc.fontSize(12).font('Helvetica').text(title, { align: 'center' });
        doc.fontSize(8).fillColor('#555').text(`Branch: ${branchName}   Warehouse: ${warehouseName}   Generated: ${new Date(generated).toLocaleString()}`, { align: 'center' }).moveDown();
        doc.fillColor('#000');
        if (rows.length) drawInventoryTable(doc, rows);
        else doc.fontSize(10).text('No inventory items found for this selection.', { align: 'center' });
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
        const customization = await Customization.getForCompany(req.user.company);
        res.json({ success: true, warehouses, stores, categories: customization.categories.filter(c => c.isActive !== false), units: customization.units.filter(u => u.isActive !== false) });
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
