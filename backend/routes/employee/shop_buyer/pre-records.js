const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const { protect, authorizeFunction, authorizeMainStock } = require('../../../middleware/auth');
const preRecordService = require('../../../services/preRecordService');
const Warehouse = require('../../../models/Warehouse');
const Customization = require('../../../models/Customization');

router.use(protect);
router.get('/options', authorizeFunction('shop_buyer', 'manager'), async (req, res, next) => {
    try {
        const query = { company: req.user.company, isActive: true };
        if (req.user.role !== 'employer') query.$or = [{ branch: req.user.branch }, { isCentral: true, servedBranches: req.user.branch }];
        else if (req.branch) query.$or = [{ branch: req.branch }, { isCentral: true, servedBranches: req.branch }];
        const warehouses = await Warehouse.find(query).populate('branch', 'name code').select('_id name code branch isCentral servedBranches').sort({ name: 1 });
        const customization = await Customization.getForCompany(req.user.company);
        res.json({ success: true, warehouses, categories: customization.categories.filter(c => c.isActive !== false), units: customization.units.filter(u => u.isActive !== false) });
    } catch (err) { next(err); }
});
const validate = (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ success: false, error: errors.array()[0].msg });
    next();
};

router.get('/', authorizeFunction('shop_buyer', 'stock', 'manager', 'cashier'), async (req, res, next) => {
    try { res.json({ success: true, ...(await preRecordService.listPreRecords(req)) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.get('/:id', authorizeFunction('shop_buyer', 'stock', 'manager', 'cashier'), async (req, res, next) => {
    try { res.json({ success: true, preRecord: await preRecordService.getPreRecord(req, req.params.id) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.post('/', authorizeFunction('shop_buyer', 'manager'), [
    body('items').isArray({ min: 1 }),
    body('warehouseId').notEmpty(),
    body('receiptImageUrl').notEmpty().withMessage('Receipt image required')
], validate, async (req, res, next) => {
    try { res.status(201).json({ success: true, preRecord: await preRecordService.createPreRecord(req, req.body) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.post('/direct-stock', authorizeFunction('stock', 'manager'), authorizeMainStock, [
    body('items').isArray({ min: 1 }).withMessage('At least one item is required'),
    body('warehouseId').notEmpty().withMessage('Warehouse is required'),
    body('receiptImageUrl').notEmpty().withMessage('Receipt image required')
], validate, async (req, res, next) => {
    try { res.status(201).json({ success: true, preRecord: await preRecordService.createDirectStockEntry(req, req.body) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.put('/:id', authorizeFunction('shop_buyer'), async (req, res, next) => {
    try { res.json({ success: true, preRecord: await preRecordService.updatePreRecord(req, req.params.id, req.body) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.put('/:id/confirm', authorizeFunction('stock', 'manager'), authorizeMainStock, async (req, res, next) => {
    try { res.json({ success: true, preRecord: await preRecordService.confirmPreRecord(req, req.params.id, req.body) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.put('/:id/reject', authorizeFunction('stock', 'manager'), authorizeMainStock, [
    body('reason').notEmpty()
], validate, async (req, res, next) => {
    try { res.json({ success: true, preRecord: await preRecordService.rejectPreRecord(req, req.params.id, req.body.reason) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.put('/:id/cancel', authorizeFunction('shop_buyer'), async (req, res, next) => {
    try { res.json({ success: true, preRecord: await preRecordService.cancelPreRecord(req, req.params.id) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

module.exports = router;
