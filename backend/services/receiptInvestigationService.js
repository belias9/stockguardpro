const Receipt = require('../models/Receipt');
const AIReceiptInvestigation = require('../models/AIReceiptInvestigation');
const JournalEntry = require('../models/JournalEntry');
const { scopeFor } = require('./businessIntelligenceService');

async function scan(req, days = 30) {
    const base = scopeFor(req); const start = new Date(Date.now() - Math.min(Number(days) || 30, 365) * 86400000);
    const receipts = await Receipt.find({ ...base, status: 'finalized', createdAt: { $gte: start } }).select('receiptId paymentMethod paymentDetails paymentStatus items subtotal totalDiscount totalTax totalAmount soldBy soldByName branch createdAt').sort({ createdAt: -1 }).limit(20000).lean();
    const byTransaction = new Map(); const candidates = [];
    for (const receipt of receipts) {
        const tx = receipt.paymentDetails?.transactionId?.trim();
        if (tx) {
            const context = [receipt.paymentMethod || 'unknown', receipt.paymentDetails?.bankName || receipt.paymentDetails?.mobileMoneyProvider || 'unspecified'];
            const key = JSON.stringify([tx, ...context]); const list = byTransaction.get(key) || []; list.push(receipt); byTransaction.set(key, list);
        }
    }
    for (const [transactionKey, list] of byTransaction) if (list.length > 1) { const [transactionId, paymentMethod, provider] = JSON.parse(transactionKey); for (const receipt of list) candidates.push({ receipt, reportedIssue: 'Duplicate transaction identifier', reason: `Transaction identifier ${transactionId} for ${paymentMethod}/${provider} appears on ${list.length} receipt(s).` }); }
    const externallySettledMethods = new Set(['card', 'bank_transfer', 'mobile_money']);
    for (const receipt of receipts) {
        if (externallySettledMethods.has(receipt.paymentMethod) && !String(receipt.paymentDetails?.transactionId || '').trim()) {
            candidates.push({ receipt, reportedIssue: 'External payment reference missing', reason: `The finalized ${receipt.paymentMethod} receipt has no recorded payment transaction identifier. Confirm the provider record and update through the normal authorised receipt workflow if needed.` });
        }
    }
    const confirmedReceipts = receipts.filter(receipt => receipt.paymentStatus === 'confirmed' && receipt._id);
    if (confirmedReceipts.length) {
        const postedReceiptIds = new Set((await JournalEntry.distinct('sourceReceipt', { company: req.user.company, status: 'posted', sourceReceipt: { $in: confirmedReceipts.map(receipt => receipt._id) } })).map(String));
        for (const receipt of confirmedReceipts) if (!postedReceiptIds.has(String(receipt._id))) {
            candidates.push({ receipt, reportedIssue: 'Confirmed receipt has no posted ledger entry', reason: 'The receipt is marked payment-confirmed, but no posted journal entry references it. This is a reconciliation candidate; verify accounting configuration and posting history before taking action.' });
        }
    }
    for (const receipt of receipts) {
        const subtotalFromItems = (receipt.items || []).reduce((sum, item) => sum + (Number(item.quantity) || 0) * (Number(item.unitPrice) || 0), 0);
        const discountFromItems = (receipt.items || []).reduce((sum, item) => sum + (Number(item.discount) || 0), 0);
        const taxFromItems = (receipt.items || []).reduce((sum, item) => sum + (Number(item.tax) || 0), 0);
        const inclusiveTax = (receipt.items || []).reduce((sum, item) => sum + (item.taxInclusive ? Number(item.tax) || 0 : 0), 0);
        const exclusiveTax = Math.max(0, taxFromItems - inclusiveTax);
        const calculatedTotal = subtotalFromItems - discountFromItems + exclusiveTax;
        const discrepancies = [];
        if (Math.abs(subtotalFromItems - Number(receipt.subtotal || 0)) > 0.02) discrepancies.push(`item subtotal ${subtotalFromItems.toFixed(2)} differs from recorded subtotal ${Number(receipt.subtotal || 0).toFixed(2)}`);
        if (Math.abs(discountFromItems - Number(receipt.totalDiscount || 0)) > 0.02) discrepancies.push(`item discounts ${discountFromItems.toFixed(2)} differ from recorded discounts ${Number(receipt.totalDiscount || 0).toFixed(2)}`);
        if (Math.abs(taxFromItems - Number(receipt.totalTax || 0)) > 0.02) discrepancies.push(`item tax ${taxFromItems.toFixed(2)} differs from recorded tax ${Number(receipt.totalTax || 0).toFixed(2)}`);
        if (Math.abs(calculatedTotal - Number(receipt.totalAmount || 0)) > 0.02) discrepancies.push(`calculated total ${calculatedTotal.toFixed(2)} differs from recorded total ${Number(receipt.totalAmount || 0).toFixed(2)}`);
        if (discrepancies.length) candidates.push({ receipt, reportedIssue: 'Receipt totals do not reconcile with item lines', reason: discrepancies.join('; ') });
    }
    const sortedAmounts = receipts.map(receipt => Number(receipt.totalAmount)).filter(value => Number.isFinite(value) && value > 0).sort((a, b) => a - b);
    if (sortedAmounts.length >= 20) {
        const percentile95 = sortedAmounts[Math.floor((sortedAmounts.length - 1) * 0.95)];
        if (percentile95 > 0) for (const receipt of receipts.filter(row => row.totalAmount >= percentile95 * 3)) candidates.push({ receipt, reportedIssue: 'Receipt amount is unusually high', reason: `Recorded amount ${Number(receipt.totalAmount).toFixed(2)} is at least three times the period 95th percentile (${percentile95.toFixed(2)}). This is a review signal, not evidence of an error.` });
    }
    const investigations = [];
    for (const candidate of candidates) {
        const r = candidate.receipt;
        const investigation = await AIReceiptInvestigation.findOneAndUpdate({ company: req.user.company, receipt: r._id, reason: candidate.reason }, { $setOnInsert: { company: req.user.company, branch: r.branch || base.branch || null, receipt: r._id, receiptNumber: r.receiptId, transactionId: r.paymentDetails?.transactionId || '', employee: r.soldBy, employeeName: r.soldByName, transactionDate: r.createdAt, reportedIssue: candidate.reportedIssue, reason: candidate.reason, inspectionHistory: [{ action: 'created', status: 'awaiting_inspection', notes: 'Investigation candidate created by deterministic scan', at: new Date() }] } }, { new: true, upsert: true, setDefaultsOnInsert: true }).lean();
        investigations.push(investigation);
    }
    return { scanned: receipts.length, candidates: investigations, reconciliation: { missingExternalPaymentReferences: candidates.filter(row => row.reportedIssue === 'External payment reference missing').length, confirmedReceiptsWithoutPostedLedgerEntry: candidates.filter(row => row.reportedIssue === 'Confirmed receipt has no posted ledger entry').length, matchedPostedReceiptEntries: confirmedReceipts.length - candidates.filter(row => row.reportedIssue === 'Confirmed receipt has no posted ledger entry').length } };
}

async function analytics(req, days = 90) {
    const base = scopeFor(req); const start = new Date(Date.now() - Math.min(Number(days) || 90, 730) * 86400000);
    const rows = await AIReceiptInvestigation.aggregate([
        { $match: { ...base, transactionDate: { $gte: start } } },
        { $group: { _id: { issue: '$reportedIssue', status: '$faultStatus' }, count: { $sum: 1 }, confirmed: { $sum: { $cond: [{ $eq: ['$faultStatus', 'confirmed_faulty'] }, 1, 0] } }, lastSeen: { $max: '$transactionDate' } } },
        { $sort: { count: -1 } }
    ]);
    const history = await AIReceiptInvestigation.aggregate([{ $match: { ...base, transactionDate: { $gte: start } } }, { $unwind: { path: '$inspectionHistory', preserveNullAndEmptyArrays: false } }, { $group: { _id: '$inspectionHistory.action', count: { $sum: 1 } } }]);
    return { type: 'calculation', period: { start, end: new Date() }, recurringIssues: rows, historyActions: history, confirmedFaults: rows.reduce((sum, row) => sum + (Number(row.confirmed) || 0), 0), note: 'Recurring issue counts summarize deterministic investigation records. They do not establish employee intent or causation; only authorised inspection can confirm a fault.' };
}

module.exports = { scan, analytics };
