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

router.get('/options', authorizeFunction('stock', 'manager'), async (req, res, next) => {
    try {
        const scope = { company: req.user.company, isActive: true };
        if (req.user.role !== 'employer') scope.branch = req.user.branch;
        const warehouses = await Warehouse.find(scope).select('_id name code branch').sort({ name: 1 });
        const stores = await Store.find(scope).select('_id name code branch').sort({ name: 1 });
        res.json({ success: true, warehouses, stores });
    } catch (err) { next(err); }
});

router.get('/store-options', authorizeTask('receipts.create', 'sales', 'manager'), async (req, res, next) => {
    try {
        const scope = { company: req.user.company, isActive: true };
        if (req.user.role !== 'employer') scope.branch = req.user.branch;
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

// PUT /api/inventory/:id
router.put('/:id', authorizeFunction('stock', 'manager'), authorizeMainStock, async (req, res, next) => {
    try { res.json({ success: true, item: await inventoryService.updateItem(req, req.params.id, req.body) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

// POST /api/inventory/:id/adjust
router.post('/:id/adjust', authorizeTask('inventory.adjust', 'stock', 'manager'), authorizeMainStock, [
    body('adjustment').isNumeric().withMessage('Adjustment must be numeric'),
    body('reason').trim().notEmpty().withMessage('Reason required')
], validate, async (req, res, next) => {
    try { res.json({ success: true, ...(await inventoryService.adjustStock(req, req.params.id, req.body)) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

// DELETE /api/inventory/:id
router.delete('/:id', authorizeFunction('stock', 'manager'), authorizeMainStock, async (req, res, next) => {
    try { res.json({ success: true, ...(await inventoryService.deactivateItem(req, req.params.id)) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

module.exports = router;
