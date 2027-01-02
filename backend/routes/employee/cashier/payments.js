/**
 * Cashier Routes
 */
const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const { protect, authorizeFunction, authorize } = require('../../../middleware/auth');
const cashierService = require('../../../services/cashierService');

router.use(protect, authorizeFunction('cashier', 'manager'));

const validate = (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
        return res.status(400).json({ success: false, error: errors.array()[0].msg });
    }
    next();
};

// GET /api/cashier/session — current session
router.get('/session', async (req, res, next) => {
    try { res.json({ success: true, session: await cashierService.getCurrentSession(req) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

// GET /api/cashier/pending — receipts awaiting confirmation
router.get('/pending', async (req, res, next) => {
    try { res.json({ success: true, receipts: await cashierService.getPendingReceipts(req) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.get('/expenses/pending', async (req, res, next) => {
    try { res.json({ success: true, expenses: await cashierService.getPendingExpenses(req) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.post('/expenses/:id/confirm-payment', async (req, res, next) => {
    try { res.json({ success: true, ...(await cashierService.confirmExpensePayment(req, req.params.id, req.body.notes)) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

// POST /api/cashier/confirm/:receiptId — confirm payment
router.post('/confirm/:receiptId', async (req, res, next) => {
    try { res.json({ success: true, ...(await cashierService.confirmPayment(req, req.params.receiptId, req.body.notes)) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

// POST /api/cashier/dispute/:receiptId — dispute payment
router.post('/dispute/:receiptId', [
    body('reason').notEmpty().withMessage('Reason required')
], validate, async (req, res, next) => {
    try { res.json({ success: true, receipt: await cashierService.disputePayment(req, req.params.receiptId, req.body.reason) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.post('/purchase/:id/confirm-payment', async (req, res, next) => {
    try { res.json({ success: true, purchase: await cashierService.confirmPurchasePayment(req, req.params.id, req.body.notes) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

// GET /api/cashier/report?date=YYYY-MM-DD — daily report
router.get('/report', async (req, res, next) => {
    try { res.json({ success: true, report: await cashierService.getDailyReport(req, req.query.date) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

// GET /api/cashier/log — immutable daily cashier transactions and journal sessions
router.get('/log', async (req, res, next) => {
    try { res.json({ success: true, ...(await cashierService.getLog(req)) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

// POST /api/cashier/close — close session
router.post('/close', async (req, res, next) => {
    try { res.json({ success: true, session: await cashierService.closeSession(req, req.body.notes) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

// GET /api/cashier/sessions — list all (manager/employer view includes profit)
router.get('/sessions', authorizeFunction('manager'), async (req, res, next) => {
    try { res.json({ success: true, ...(await cashierService.listSessions(req)) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

// POST /api/cashier/sessions/:id/confirm-handover — employer/manager confirms money received
router.post('/sessions/:id/confirm-handover', authorizeFunction('manager'), [
    body('receivedAmount').isFloat({ min: 0 }).withMessage('Valid amount received required')
], validate, async (req, res, next) => {
    try { res.json({ success: true, session: await cashierService.confirmHandover(req, req.params.id, req.body.receivedAmount, req.body.notes) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

// Reopening a closed receipt/cashier session is an employer-only action.
router.post('/sessions/:id/reopen', authorize('employer'), async (req, res, next) => {
    try { res.json({ success: true, session: await cashierService.reopenSession(req, req.params.id) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

module.exports = router;
