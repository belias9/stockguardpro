/**
 * Cashier Service
 * Daily session management + money confirmation.
 * Profit is stripped server-side for cashier role.
 */
const CashierSession = require('../models/CashierSession');
const Receipt = require('../models/Receipt');
const Store = require('../models/Store');
const Branch = require('../models/Branch');
const mongoose = require('mongoose');
const auditHelper = require('../utils/auditHelper');
const AccountingEntry = require('../models/AccountingEntry');
const PreRecord = require('../models/PreRecord');
const { clearConfirmedCredit } = require('./receiptService');

// ============================================================
// Get or create today's session for cashier
// ============================================================
async function getOrCreateSession(req) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    let session = await CashierSession.findOne({
        cashier: req.user._id,
        date: today
    });

    if (!session) {
        session = await CashierSession.create({
            company: req.user.company,
            branch: req.user.branch,
            cashier: req.user._id,
            cashierName: `${req.user.firstName} ${req.user.lastName}`,
            date: today
        });
    }

    return session;
}

// ============================================================
// Get current session
// ============================================================
async function getCurrentSession(req) {
    const session = await getOrCreateSession(req);
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const end = new Date(start); end.setDate(end.getDate() + 1);
    const [sales] = await Receipt.aggregate([{ $match: { company: req.user.company, branch: req.user.branch, paymentStatus: 'confirmed', status: { $nin: ['cancelled', 'refunded'] }, createdAt: { $gte: start, $lt: end } } }, { $group: { _id: null, total: { $sum: '$totalAmount' }, credit: { $sum: { $cond: [{ $eq: ['$paymentMethod', 'credit'] }, '$totalAmount', 0] } } } }]);
    const [expenses] = await AccountingEntry.aggregate([{ $match: { company: req.user.company, branch: req.user.branch, type: 'expense', status: 'approved', paymentConfirmedBy: req.user._id, paymentConfirmedAt: { $gte: start, $lt: end } } }, { $group: { _id: null, total: { $sum: '$amount' } } }]);
    const paymentMethods = session.totals.paymentMethods instanceof Map ? Object.fromEntries(session.totals.paymentMethods) : { ...(session.totals.paymentMethods || {}) };
    return { ...session.toPublicJSON('cashier'), summary: { totalSales: session.totals.totalReceived || 0, creditSales: paymentMethods.credit || 0, totalExpenses: session.totals.totalExpenses || expenses?.total || 0, totalConfirmedPayments: session.totals.totalReceived || 0, paymentMethods } };
}

async function getPendingExpenses(req) {
    return AccountingEntry.find({ company: req.user.company, branch: req.user.branch, type: 'expense', status: 'approved', paymentConfirmedBy: null })
        .populate('createdBy', 'firstName lastName').populate('approvedBy', 'firstName lastName').sort({ date: 1, createdAt: 1 }).limit(200).lean();
}

async function confirmExpensePayment(req, id, notes = '') {
    const isCashier = req.user.role !== 'employer' && req.user.activeRoles?.includes('cashier');
    if (!isCashier) throw { status: 403, message: 'Only a cashier can confirm branch expense payment' };
    const entry = await AccountingEntry.findOne({ _id: id, company: req.user.company, branch: req.user.branch, type: 'expense', status: 'approved' });
    if (!entry) throw { status: 404, message: 'Approved expense not found' };
    if (entry.paymentConfirmedBy) throw { status: 409, message: 'This expense is already confirmed by a cashier' };
    const session = await getOrCreateSession(req);
    if (session.status === 'closed') throw { status: 409, message: 'This cashier session is closed. The employer must reopen it.' };
    entry.paymentConfirmedBy = req.user._id; entry.paymentConfirmedAt = new Date();
    await entry.save();
    session.cashOutflows.push({ accountingEntry: entry._id, amount: entry.amount, description: `${entry.category}: ${entry.description || notes}`.slice(0, 500) });
    session.recalculateTotals(); await session.save();
    await auditHelper.log(req, { action: 'ACCOUNTING_EXPENSE_PAYMENT_CONFIRMED', entityType: 'AccountingEntry', entityId: entry._id, entityName: `${entry.category}: ${entry.amount}` });
    return { entry, session: session.toPublicJSON('cashier') };
}

// ============================================================
// Get pending receipts (awaiting payment confirmation)
// ============================================================
async function getPendingReceipts(req) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const session = await getOrCreateSession(req);
    if (session.status === 'closed') return [];
    const receipts = await Receipt.find({
        company: req.user.company,
        branch: req.user.branch,
        $or: [
            { paymentStatus: 'pending' },
            { paymentStatus: 'confirmed', requiresCashierReconfirmation: true }
        ],
        status: { $in: ['draft', 'finalized'] },
        createdAt: { $gte: today }
    })
        .populate('soldBy', 'firstName lastName')
        .sort({ createdAt: 1 });

    // Strip profit from cashier view
    return receipts.map(r => r.toPublicJSON('cashier'));
}

// ============================================================
// Confirm payment (adds to session)
// ============================================================
async function confirmPayment(req, receiptId, notes) {
    const isCashier = req.user.role !== 'employer' && req.user.activeRoles?.includes('cashier') && !req.user.activeRoles?.includes('manager');
    const cashierSession = isCashier ? await getOrCreateSession(req) : null;
    if (cashierSession?.status === 'closed') throw { status: 409, message: 'This cashier session is closed. Only the employer can reopen it.' };
    const receipt = await Receipt.findOne({
        _id: receiptId,
        company: req.user.company,
        branch: req.user.branch
    });

    if (!receipt) throw { status: 404, message: 'Receipt not found' };
    const isReconfirmation = receipt.paymentStatus === 'confirmed' && receipt.requiresCashierReconfirmation;
    if (receipt.paymentStatus === 'confirmed' && !isReconfirmation) throw { status: 400, message: 'Payment already confirmed' };
    if (isReconfirmation && !isCashier) throw { status: 403, message: 'Only the cashier can reconfirm this payment' };

    // Confirm the receipt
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

    // Add to cashier session
    let session = null;
    if (isCashier) {
        session = cashierSession || await getOrCreateSession(req);
        session.addTransaction({ receipt: receipt._id, receiptId: receipt.receiptId, amount: receipt.totalAmount, cost: receipt.totalCost, paymentMethod: receipt.paymentMethod });
        await session.save();
    }

    await auditHelper.log(req, {
        action: 'PAYMENT_CONFIRM',
        entityType: 'Receipt',
        entityId: receipt._id,
        entityName: receipt.receiptId
    });

    return {
        receipt: receipt.toPublicJSON('cashier'),
        session: session ? session.toPublicJSON('cashier') : null
    };
}

// ============================================================
// Dispute payment
// ============================================================
async function disputePayment(req, receiptId, reason) {
    if (!reason) throw { status: 400, message: 'Dispute reason required' };

    const receipt = await Receipt.findOne({
        _id: receiptId,
        company: req.user.company,
        branch: req.user.branch
    });

    if (!receipt) throw { status: 404, message: 'Receipt not found' };
    if (receipt.paymentStatus === 'confirmed') {
        throw { status: 400, message: 'Cannot dispute a confirmed payment' };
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

    return receipt.toPublicJSON('cashier');
}

// ============================================================
// Get daily report (session summary)
// ============================================================
async function getDailyReport(req, date) {
    const reportDate = date ? new Date(date) : new Date();
    reportDate.setHours(0, 0, 0, 0);

    const session = await CashierSession.findOne({
        cashier: req.user._id,
        date: reportDate
    });

    if (!session) {
        throw { status: 404, message: 'No session found for this date' };
    }

    // Cashier sees own session without profit
    return session.toPublicJSON('cashier');
}

async function confirmPurchasePayment(req, preRecordId, notes = '') {
    const query = { _id: preRecordId, company: req.user.company };
    if (req.user.role !== 'employer') query.branch = req.user.branch;
    const purchase = await PreRecord.findOne(query);
    if (!purchase) throw { status: 404, message: 'Purchase receipt not found' };
    if (purchase.status !== 'confirmed') throw { status: 409, message: 'The purchase must be confirmed by Stock before payment can be recorded' };
    if (purchase.paymentConfirmation?.confirmedBy) throw { status: 409, message: `Payment was already confirmed by ${purchase.paymentConfirmation.confirmedByName || 'another cashier'}` };
    const expense = await AccountingEntry.findOne({ company: purchase.company, reference: purchase.preRecordId, type: 'expense' });
    if (expense) {
        expense.paymentConfirmedBy = req.user._id;
        expense.paymentConfirmedAt = new Date();
        await expense.save();
    } else if (Number(purchase.totalCost) > 0) {
        const created = await AccountingEntry.create({ company: purchase.company, branch: purchase.branch, type: 'expense', category: 'inventory_purchase', description: `Purchase ${purchase.preRecordId}`, amount: Number(purchase.totalCost), date: purchase.purchaseDate || new Date(), reference: purchase.preRecordId, counterparty: purchase.supplier?.name || '', createdBy: req.user._id, paymentConfirmedBy: req.user._id, paymentConfirmedAt: new Date(), status: 'approved', approvedBy: req.user._id, approvedAt: new Date() });
        await require('./ledgerService').postAccountingEntry(created, req.user._id);
    }
    purchase.paymentConfirmation = { confirmedBy: req.user._id, confirmedByName: `${req.user.firstName} ${req.user.lastName}`, confirmedAt: new Date(), notes: String(notes || '').trim().slice(0, 500) };
    await purchase.save();
    await auditHelper.log(req, { action: 'PURCHASE_PAYMENT_CONFIRMED', entityType: 'PreRecord', entityId: purchase._id, entityName: purchase.preRecordId, changes: { after: { paidBy: req.user._id, amount: purchase.totalCost } } });
    return purchase.toPublicJSON(req.user.role === 'employer' ? 'employer' : 'cashier');
}

// ============================================================
// Close session (end of day)
// ============================================================
async function closeSession(req, notes) {
    const session = await getOrCreateSession(req);
    session.close(notes || 'End of day');
    await session.save();

    await require('./notificationService').notifyApprovalIncharge({
        company: req.user.company,
        branch: req.user.branch,
        type: 'cashier_handover',
        title: 'Cashier handover requires confirmation',
        message: `${session.cashierName} closed a session with ${session.totals.totalReceived.toFixed(2)} expected. Confirm the money received.`,
        page: 'manager-approvals',
        entityType: 'CashierSession',
        entityId: session._id
    });

    await auditHelper.log(req, {
        action: 'UPDATE',
        entityType: 'CashierSession',
        entityId: session._id,
        entityName: `Session ${session.date.toISOString().slice(0, 10)}`
    });

    return session.toPublicJSON('cashier');
}

async function reopenSession(req, id) {
    if (req.user.role !== 'employer') throw { status: 403, message: 'Only the employer can reopen a closed cashier session' };
    const session = await CashierSession.findOne({ _id: id, company: req.user.company, status: 'closed' });
    if (!session) throw { status: 404, message: 'Closed cashier session not found' };
    session.status = 'open';
    session.closedAt = null;
    session.handoverStatus = 'not_ready';
    session.handover.receivedAmount = null;
    session.handover.confirmedBy = null;
    session.handover.confirmedByName = '';
    session.handover.confirmedAt = null;
    session.handover.notes = '';
    session.notes = `${session.notes || ''}${session.notes ? ' | ' : ''}Reopened by employer on ${new Date().toISOString()}`;
    await session.save();
    await auditHelper.log(req, { action: 'UPDATE', entityType: 'CashierSession', entityId: session._id, entityName: `Reopened session ${session.date.toISOString().slice(0, 10)}` });
    return session.toPublicJSON('employer');
}

// ============================================================
// List all sessions (employer/manager only — includes profit)
// ============================================================
async function listSessions(req) {
    const { date, cashierId, page = 1, limit = 20 } = req.query;
    const skip = (parseInt(page) - 1) * parseInt(limit);

    const query = { company: req.user.company };

    if (req.user.role !== 'employer') query.branch = req.user.branch;
    else if (req.branch) query.branch = req.branch;

    if (date) {
        const d = new Date(date);
        d.setHours(0, 0, 0, 0);
        query.date = d;
    }
    if (cashierId) query.cashier = cashierId;

    const sessions = await CashierSession.find(query)
        .populate('cashier', 'firstName lastName')
        .sort({ date: -1 })
        .skip(skip)
        .limit(parseInt(limit));

    const total = await CashierSession.countDocuments(query);

    // Employer/manager sees profit
    const viewerRole = req.user.role === 'employer' || req.user.activeRoles?.includes('manager')
        ? 'employer'
        : 'cashier';

    return {
        sessions: sessions.map(s => s.toPublicJSON(viewerRole)),
        total,
        page: parseInt(page),
        pages: Math.ceil(total / parseInt(limit))
    };
}

async function getLog(req) {
    const { date, cashierId, branchId, storeId } = req.query;
    const query = { company: req.user.company };
    if (req.user.role !== 'employer') {
        query.branch = req.user.branch;
        if (branchId && String(branchId) !== String(req.user.branch)) throw { status: 403, message: 'You can only view cashier logs for your branch' };
    } else if (branchId) {
        const branch = await Branch.findOne({ _id: branchId, company: req.user.company, isDeleted: { $ne: true } }).select('_id').lean();
        if (!branch) throw { status: 404, message: 'Branch not found' };
        query.branch = branch._id;
    } else if (req.query.allBranches !== 'true' && req.branch) query.branch = req.branch;
    if (date) {
        const d = new Date(date); d.setHours(0, 0, 0, 0);
        query.date = d;
    }
    if (cashierId && (req.user.role === 'employer' || req.user.activeRoles?.includes('manager'))) query.cashier = cashierId;
    if (req.user.role !== 'employer' && !req.user.activeRoles?.includes('manager')) query.cashier = req.user._id;
    let storeReceiptIds = null;
    if (storeId) {
        if (!mongoose.isValidObjectId(storeId)) throw { status: 400, message: 'Invalid store selection' };
        const store = await Store.findOne({ _id: storeId, company: req.user.company }).select('_id branch').lean();
        if (!store) throw { status: 404, message: 'Store not found' };
        if (query.branch && String(store.branch) !== String(query.branch)) throw { status: 400, message: 'Choose a store in the selected branch' };
        if (req.user.role !== 'employer' && String(store.branch) !== String(req.user.branch)) throw { status: 403, message: 'Store is outside your branch access' };
        const receiptQuery = { company: req.user.company, store: store._id };
        if (query.branch) receiptQuery.branch = query.branch;
        storeReceiptIds = await Receipt.distinct('_id', receiptQuery);
        if (!storeReceiptIds.length) return { sessions: [], rows: [] };
        query['transactions.receipt'] = { $in: storeReceiptIds };
    }
    const sessions = await CashierSession.find(query).sort({ date: -1, openedAt: -1 }).limit(100).lean();
    const viewerRole = req.user.role === 'employer' || req.user.activeRoles?.includes('manager') ? 'employer' : 'cashier';
    const allowedReceipts = storeReceiptIds ? new Set(storeReceiptIds.map(id => String(id))) : null;
    const rows = sessions.flatMap(session => (session.transactions || []).filter(transaction => !allowedReceipts || allowedReceipts.has(String(transaction.receipt))).map(transaction => ({
        date: session.date, cashier: session.cashierName, branch: session.branch,
        receiptId: transaction.receiptId, amount: transaction.amount,
        paymentMethod: transaction.paymentMethod, disputed: transaction.disputed,
        confirmedAt: transaction.confirmedAt, sessionStatus: session.status,
        handoverStatus: session.handoverStatus,
        ...(viewerRole === 'employer' ? { cost: transaction.cost, profit: transaction.profit } : {})
    })));
    return { sessions: sessions.map(session => {
        const model = new CashierSession(session);
        return model.toPublicJSON(viewerRole);
    }), rows };
}

// Confirm physical cash/payment handover after the cashier has closed the session.
async function confirmHandover(req, sessionId, receivedAmount, notes) {
    if (receivedAmount === undefined || receivedAmount === null || Number.isNaN(Number(receivedAmount)) || Number(receivedAmount) < 0) {
        throw { status: 400, message: 'A valid amount received is required' };
    }
    const query = { _id: sessionId, company: req.user.company };
    if (req.user.role !== 'employer') query.branch = req.user.branch;
    const session = await CashierSession.findOne(query);
    if (!session) throw { status: 404, message: 'Cashier session not found' };
    const expectedAmount = Number(session.handover?.expectedAmount ?? session.totals.totalReceived ?? 0);
    const actualAmount = Number(receivedAmount);
    const variance = Math.round((actualAmount - expectedAmount) * 100) / 100;
    try { session.confirmHandover(req.user, actualAmount, String(notes || '').slice(0, 500)); }
    catch (err) { throw { status: 400, message: err.message }; }
    await session.save();
    if (variance !== 0) {
        await require('./notificationService').notifyApprovalIncharge({
            company: req.user.company,
            branch: session.branch,
            type: 'cashier_handover_variance',
            title: 'Cashier handover variance detected',
            message: `${session.cashierName}: expected ${expectedAmount.toFixed(2)}, received ${actualAmount.toFixed(2)} (${variance > 0 ? '+' : ''}${variance.toFixed(2)}).`,
            page: 'manager-approvals',
            entityType: 'CashierSession',
            entityId: session._id
        });
    }
    await auditHelper.log(req, {
        action: 'UPDATE', entityType: 'CashierSession', entityId: session._id,
        entityName: `Cash handover ${session.cashierName}`,
        changes: { before: { expectedAmount }, after: { receivedAmount: actualAmount, variance } },
        severity: variance !== 0 ? 'warning' : 'info'
    });
    return session.toPublicJSON('employer');
}

module.exports = {
    getOrCreateSession,
    getCurrentSession,
    getPendingReceipts,
    getPendingExpenses,
    confirmExpensePayment,
    confirmPayment,
    disputePayment,
    getDailyReport,
    confirmPurchasePayment,
    closeSession,
    reopenSession,
    listSessions,
    getLog,
    confirmHandover
};
