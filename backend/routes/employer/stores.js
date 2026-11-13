const express = require('express');
const { body, validationResult } = require('express-validator');
const { protect, authorize } = require('../../middleware/auth');
const storeService = require('../../services/storeService');

const router = express.Router();
router.use(protect, authorize('employer'));
const validate = (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ success: false, error: errors.array()[0].msg });
    next();
};

router.get('/', async (req, res, next) => {
    try { res.json({ success: true, ...(await storeService.listStores(req)) }); } catch (e) { next(e); }
});
router.post('/', [body('name').trim().notEmpty(), body('branchId').notEmpty(), body('code').optional().trim()], validate, async (req, res, next) => {
    try { res.status(201).json({ success: true, store: await storeService.createStore(req, req.body) }); }
    catch (e) { if (e.status) return res.status(e.status).json({ success: false, error: e.message }); next(e); }
});
router.put('/:id', async (req, res, next) => {
    try { res.json({ success: true, store: await storeService.updateStore(req, req.params.id, req.body) }); }
    catch (e) { if (e.status) return res.status(e.status).json({ success: false, error: e.message }); next(e); }
});
router.delete('/:id', async (req, res, next) => {
    try { res.json({ success: true, store: await storeService.deactivateStore(req, req.params.id) }); }
    catch (e) { if (e.status) return res.status(e.status).json({ success: false, error: e.message }); next(e); }
});

module.exports = router;
