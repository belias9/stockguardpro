const Receipt = require('../models/Receipt');
const Inventory = require('../models/Inventory');
const AccountingEntry = require('../models/AccountingEntry');
const PreRecord = require('../models/PreRecord');
const Company = require('../models/company');
const JournalEntry = require('../models/JournalEntry');
const LedgerAccount = require('../models/LedgerAccount');
const BankReconciliation = require('../models/BankReconciliation');
const SubledgerEntry = require('../models/SubledgerEntry');
const SalesTarget = require('../models/SalesTarget');
const AIReceiptInvestigation = require('../models/AIReceiptInvestigation');
const { SOURCE_POSTINGS } = require('./ledgerService');
const { buildCashFlowStatement } = require('./cashFlowStatementService');

const NET_SALES = { $max: [0, { $subtract: [{ $subtract: [{ $ifNull: ['$subtotal', '$totalAmount'] }, { $ifNull: ['$totalDiscount', 0] }] }, { $ifNull: ['$totalTax', 0] }] }] };
const RECEIPT_GROSS_PROFIT = { $subtract: [NET_SALES, { $ifNull: ['$totalCost', 0] }] };

function startOfDay(date) { const d = new Date(date); d.setHours(0, 0, 0, 0); return d; }
function addDays(date, days) { const d = new Date(date); d.setDate(d.getDate() + days); return d; }
function percentChange(current, previous) { if (!previous) return current ? null : 0; return Math.round(((current - previous) / Math.abs(previous)) * 10000) / 100; }
function scopeFor(req) {
    const branch = req.user.role === 'employer' ? (req.branch || null) : req.user.branch;
    return { company: req.user.company, ...(branch ? { branch } : {}) };
}

async function getSnapshot(req, { start, end, includeComparison = true, comparisonStart, comparisonEnd } = {}) {
    const currentEnd = end ? new Date(end) : new Date();
    const currentStart = start ? new Date(start) : startOfDay(currentEnd);
    const days = Math.max(1, Math.ceil((currentEnd - currentStart) / 86400000));
    const previousEnd = comparisonEnd ? new Date(comparisonEnd) : currentStart;
    const previousStart = comparisonStart ? new Date(comparisonStart) : addDays(previousEnd, -days);
    const base = scopeFor(req);
    const accountingBase = { ...base, status: 'approved' };

    async function periodMetrics(periodStart, periodEnd, includeCurrentInventory = false) {
        const [sales, accountingMovements, purchases, stock] = await Promise.all([
            Receipt.aggregate([
                { $match: { ...base, status: 'finalized', paymentStatus: 'confirmed', createdAt: { $gte: periodStart, $lt: periodEnd } } },
                { $group: { _id: null, receipts: { $sum: 1 }, revenue: { $sum: NET_SALES }, cost: { $sum: '$totalCost' }, profit: { $sum: RECEIPT_GROSS_PROFIT }, discounts: { $sum: '$totalDiscount' } } }
            ]),
            AccountingEntry.aggregate([
                { $match: { ...accountingBase, date: { $gte: periodStart, $lt: periodEnd }, type: { $in: ['income', 'expense', 'operating_expense'] } } },
                { $group: { _id: '$type', total: { $sum: '$amount' }, count: { $sum: 1 } } }
            ]),
            PreRecord.aggregate([
                { $match: { ...base, status: 'confirmed', purchaseDate: { $gte: periodStart, $lt: periodEnd } } },
                { $group: { _id: null, total: { $sum: '$totalCost' }, count: { $sum: 1 } } }
            ]),
            includeCurrentInventory ? Inventory.aggregate([
                { $match: { ...base, isActive: true } },
                { $group: { _id: null, items: { $sum: 1 }, quantity: { $sum: '$quantity' }, value: { $sum: { $multiply: ['$quantity', '$unitCost'] } }, lowStock: { $sum: { $cond: [{ $lte: ['$quantity', '$reorderPoint'] }, 1, 0] } }, outOfStock: { $sum: { $cond: [{ $lte: ['$quantity', 0] }, 1, 0] } } } }
            ]) : Promise.resolve([])
        ]);
        const s = sales[0] || { receipts: 0, revenue: 0, cost: 0, profit: 0, discounts: 0 };
        const movementByType = Object.fromEntries(accountingMovements.map(row => [row._id, Number(row.total) || 0]));
        const approvedExpenses = (movementByType.expense || 0) + (movementByType.operating_expense || 0);
        const approvedOtherIncome = movementByType.income || 0;
        const recordedNetResult = Number(s.profit || 0) + approvedOtherIncome - approvedExpenses;
        return {
            start: periodStart, end: periodEnd,
            receipts: s.receipts, revenue: s.revenue, costOfSales: s.cost, grossProfit: s.profit,
            grossMarginPercent: s.revenue ? Math.round((s.profit / s.revenue) * 10000) / 100 : null,
            discountRatePercent: s.revenue ? Math.round((s.discounts / s.revenue) * 10000) / 100 : null,
            discounts: s.discounts, expenses: approvedExpenses, approvedOtherIncome, recordedNetResult,
            recordedNetMarginPercent: s.revenue ? Math.round((recordedNetResult / s.revenue) * 10000) / 100 : null,
            purchaseSpend: purchases[0]?.total || 0,
            ...(includeCurrentInventory ? { inventory: stock[0] || { items: 0, quantity: 0, value: 0, lowStock: 0, outOfStock: 0 } } : {})
        };
    }

    const current = await periodMetrics(currentStart, currentEnd, true);
    const previous = includeComparison ? await periodMetrics(previousStart, previousEnd, false) : null;
    const comparison = previous ? {
        revenuePercent: percentChange(current.revenue, previous.revenue),
        grossProfitPercent: percentChange(current.grossProfit, previous.grossProfit),
        expensePercent: percentChange(current.expenses, previous.expenses),
        purchaseSpendPercent: percentChange(current.purchaseSpend, previous.purchaseSpend),
        receiptsPercent: percentChange(current.receipts, previous.receipts),
        grossMarginPercent: percentChange(current.grossMarginPercent || 0, previous.grossMarginPercent || 0),
        grossMarginPoints: current.grossMarginPercent === null || previous.grossMarginPercent === null ? null : Math.round((current.grossMarginPercent - previous.grossMarginPercent) * 100) / 100,
        discountsPercent: percentChange(current.discounts, previous.discounts),
        discountRatePoints: current.discountRatePercent === null || previous.discountRatePercent === null ? null : Math.round((current.discountRatePercent - previous.discountRatePercent) * 100) / 100,
        costOfSalesPercent: percentChange(current.costOfSales, previous.costOfSales),
        recordedNetResultPercent: percentChange(current.recordedNetResult, previous.recordedNetResult),
        recordedNetMarginPoints: current.recordedNetMarginPercent === null || previous.recordedNetMarginPercent === null ? null : Math.round((current.recordedNetMarginPercent - previous.recordedNetMarginPercent) * 100) / 100
    } : null;
    return { scope: { company: req.user.company, branch: base.branch || null }, current, previous, comparison, generatedAt: new Date(), revenueBasis: 'Receipt subtotal less discounts and recorded tax; cash collected includes tax and is reported separately.' };
}

function datePartsInZone(date, timeZone) {
    const values = new Intl.DateTimeFormat('en-CA', {
        timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
    }).formatToParts(date).reduce((result, part) => {
        if (part.type !== 'literal') result[part.type] = Number(part.value);
        return result;
    }, {});
    return { year: values.year, month: values.month, day: values.day, hour: values.hour, minute: values.minute, second: values.second };
}

function zonedMidnight(parts, timeZone) {
    const target = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour || 0, parts.minute || 0, parts.second || 0);
    let candidate = target;
    for (let attempt = 0; attempt < 4; attempt++) {
        const local = datePartsInZone(new Date(candidate), timeZone);
        const represented = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute, local.second);
        const difference = target - represented;
        if (!difference) break;
        candidate += difference;
    }
    return new Date(candidate);
}

function shiftDate(parts, days) {
    const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
    return { ...parts, year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

function shiftMonth(parts, months) {
    const first = new Date(Date.UTC(parts.year, parts.month - 1 + months, 1));
    const year = first.getUTCFullYear(); const month = first.getUTCMonth() + 1;
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return { ...parts, year, month, day: Math.min(parts.day, lastDay) };
}

function shiftYear(parts, years) {
    const year = parts.year + years;
    const lastDay = new Date(Date.UTC(year, parts.month, 0)).getUTCDate();
    return { ...parts, year, day: Math.min(parts.day, lastDay) };
}

function buildCalendarPeriods(period, now = new Date(), timeZone = 'UTC') {
    if (!['day', 'week', 'month', 'year'].includes(period)) throw new Error('Period must be day, week, month, or year');
    const currentDate = datePartsInZone(now, timeZone);
    let currentStartDate;
    let previousStartDate;
    let previousEndDate;
    if (period === 'day') {
        currentStartDate = { year: currentDate.year, month: currentDate.month, day: currentDate.day };
        previousStartDate = shiftDate(currentStartDate, -1);
        previousEndDate = shiftDate(currentDate, -1);
    } else if (period === 'week') {
        const weekday = new Date(Date.UTC(currentDate.year, currentDate.month - 1, currentDate.day)).getUTCDay();
        currentStartDate = { ...shiftDate(currentDate, -((weekday + 6) % 7)), hour: 0, minute: 0, second: 0 };
        previousStartDate = shiftDate(currentStartDate, -7);
        previousEndDate = shiftDate(currentDate, -7);
    } else if (period === 'month') {
        currentStartDate = { year: currentDate.year, month: currentDate.month, day: 1 };
        previousStartDate = currentDate.month === 1 ? { year: currentDate.year - 1, month: 12, day: 1 } : { year: currentDate.year, month: currentDate.month - 1, day: 1 };
        previousEndDate = shiftMonth(currentDate, -1);
    } else {
        currentStartDate = { year: currentDate.year, month: 1, day: 1 };
        previousStartDate = { year: currentDate.year - 1, month: 1, day: 1 };
        previousEndDate = shiftYear(currentDate, -1);
    }
    return {
        period,
        timeZone,
        current: { start: zonedMidnight(currentStartDate, timeZone), end: new Date(now) },
        previous: { start: zonedMidnight(previousStartDate, timeZone), end: zonedMidnight(previousEndDate, timeZone) }
    };
}

async function getCalendarComparison(req, period = 'day', now = new Date()) {
    let timeZone = 'UTC';
    const company = await Company.findById(req.user.company).select('settings.timezone').lean();
    if (company?.settings?.timezone) {
        try { new Intl.DateTimeFormat('en-US', { timeZone: company.settings.timezone }); timeZone = company.settings.timezone; } catch (_) { /* Keep the safe UTC fallback for invalid legacy settings. */ }
    }
    const ranges = buildCalendarPeriods(period, now, timeZone);
    const snapshot = await getSnapshot(req, {
        start: ranges.current.start,
        end: ranges.current.end,
        comparisonStart: ranges.previous.start,
        comparisonEnd: ranges.previous.end
    });
    return { ...snapshot, period: ranges.period, timeZone: ranges.timeZone, currentRange: ranges.current, previousRange: ranges.previous };
}

async function getFindings(req, snapshot, options = {}) {
    const findings = [];
    const { current, comparison } = snapshot;
    const anomalyPercent = Math.max(1, Math.min(Number(options.anomalyPercent) || 20, 1000));
    if (current.inventory.outOfStock) findings.push({ kind: 'anomaly', priority: 'high', title: 'Products are out of stock', summary: `${current.inventory.outOfStock} active inventory item(s) have zero or negative quantity. Review replenishment and pending dispatches.`, evidence: [{ label: 'Items', value: current.inventory.outOfStock, source: 'Inventory' }] });
    if (current.inventory.lowStock) findings.push({ kind: 'fact', priority: 'medium', title: 'Low-stock items require attention', summary: `${current.inventory.lowStock} active item(s) are at or below their reorder point.`, evidence: [{ label: 'Items', value: current.inventory.lowStock, source: 'Inventory' }] });
    if (comparison?.revenuePercent !== null && comparison?.revenuePercent !== undefined && comparison.revenuePercent <= -anomalyPercent) findings.push({ kind: 'anomaly', priority: 'high', title: 'Revenue declined materially', summary: `Revenue is down ${Math.abs(comparison.revenuePercent)}%, exceeding the configured ${anomalyPercent}% review threshold for the equivalent previous period. This is a signal for review, not proof of a cause.`, evidence: [{ label: 'Change', value: comparison.revenuePercent, source: 'Receipts' }, { label: 'Configured threshold', value: anomalyPercent, source: 'AI configuration' }] });
    if (comparison?.revenuePercent > 0) findings.push({ kind: 'calculation', priority: 'info', title: 'Revenue trend', summary: `Revenue increased ${comparison.revenuePercent}% versus the equivalent previous period.`, evidence: [{ label: 'Change', value: comparison.revenuePercent, source: 'Receipts' }] });
    if (comparison?.revenuePercent > 0 && comparison?.grossProfitPercent !== null && comparison?.grossProfitPercent !== undefined && comparison.grossProfitPercent < comparison.revenuePercent && current.revenue > 0) {
        findings.push({ kind: 'anomaly', priority: comparison.grossProfitPercent < 0 ? 'high' : 'medium', title: 'Gross profit is not keeping pace with revenue', summary: `Revenue increased ${comparison.revenuePercent}% while gross profit changed ${comparison.grossProfitPercent}%. Gross margin moved ${comparison.grossMarginPoints ?? 'an unavailable number of'} percentage points. Review discounting, item mix, recorded costs and tax treatment; this comparison does not establish a cause.`, evidence: [{ label: 'Revenue change', value: comparison.revenuePercent, source: 'Finalized, payment-confirmed receipts' }, { label: 'Gross-profit change', value: comparison.grossProfitPercent, source: 'Finalized, payment-confirmed receipts' }, { label: 'Gross-margin point change', value: comparison.grossMarginPoints, source: 'Current versus equivalent previous period' }] });
    }
    if (comparison?.purchaseSpendPercent !== null && comparison?.purchaseSpendPercent !== undefined && comparison.purchaseSpendPercent >= anomalyPercent && comparison?.revenuePercent !== null && comparison?.revenuePercent !== undefined && comparison.revenuePercent <= 0) {
        findings.push({ kind: 'anomaly', priority: 'medium', title: 'Purchase spend rose while revenue did not', summary: `Confirmed purchase spend increased ${comparison.purchaseSpendPercent}% while revenue changed ${comparison.revenuePercent}% over equivalent periods. This co-occurrence does not establish a cause; review stock replenishment, purchase timing, sales mix and inventory on hand.`, evidence: [{ label: 'Purchase spend change', value: comparison.purchaseSpendPercent, source: 'Confirmed pre-recorded purchases' }, { label: 'Revenue change', value: comparison.revenuePercent, source: 'Finalized, payment-confirmed receipts' }] });
    }
    if (current.revenue && current.grossProfit < 0) findings.push({ kind: 'anomaly', priority: 'critical', title: 'Negative gross profit detected', summary: 'Recorded cost of sales exceeds recorded revenue for this period. Verify prices, costs, discounts and transaction records.', evidence: [{ label: 'Revenue', value: current.revenue, source: 'Receipts' }, { label: 'Gross profit', value: current.grossProfit, source: 'Receipts' }] });
    if (comparison?.expensePercent >= anomalyPercent && current.expenses > 0) findings.push({ kind: 'anomaly', priority: 'high', title: 'Operating expenses increased materially', summary: `Approved operating expenses increased ${comparison.expensePercent}% versus the equivalent previous period. This identifies a change, not its cause.`, evidence: [{ label: 'Change', value: comparison.expensePercent, source: 'Approved accounting entries' }, { label: 'Threshold', value: anomalyPercent, source: 'AI configuration' }] });
    if (comparison?.grossProfitPercent !== null && comparison?.grossProfitPercent <= -anomalyPercent && current.revenue > 0) findings.push({ kind: 'anomaly', priority: 'high', title: 'Gross profit declined materially', summary: `Gross profit fell ${Math.abs(comparison.grossProfitPercent)}% versus the equivalent previous period. Review item mix, cost updates, discounts and refunds.`, evidence: [{ label: 'Change', value: comparison.grossProfitPercent, source: 'Confirmed receipts' }] });
    if (current.recordedNetResult !== undefined && comparison?.recordedNetResultPercent !== null && comparison?.recordedNetResultPercent !== undefined && comparison.recordedNetResultPercent <= -anomalyPercent) findings.push({ kind: 'anomaly', priority: 'high', title: 'Recorded operating result declined materially', summary: `Receipt gross profit plus approved other income minus approved operating expenses is down ${Math.abs(comparison.recordedNetResultPercent)}% versus the equivalent period. It is a partial management measure; unrecorded expenses, tax treatment and incomplete postings can change the result.`, evidence: [{ label: 'Recorded result change', value: comparison.recordedNetResultPercent, source: 'Confirmed receipts and approved accounting entries' }, { label: 'Current recorded result', value: current.recordedNetResult, source: 'Confirmed receipts and approved accounting entries' }] });
    if (current.grossMarginPercent !== null && current.grossMarginPercent < 0) findings.push({ kind: 'anomaly', priority: 'critical', title: 'Negative gross margin detected', summary: `Recorded gross margin is ${current.grossMarginPercent}%. Verify item costs, prices, discounts and tax treatment before relying on the result.`, evidence: [{ label: 'Gross margin', value: current.grossMarginPercent, source: 'Confirmed receipts' }] });
    if (current.discountRatePercent > 20 && current.revenue > 0) findings.push({ kind: 'anomaly', priority: 'medium', title: 'Discounts are a large share of sales', summary: `Recorded discounts are ${current.discountRatePercent}% of pre-discount sales for this period. Review discount policy and approvals.`, evidence: [{ label: 'Discount rate', value: current.discountRatePercent, source: 'Discount amount divided by receipt subtotal' }, { label: 'Discounts', value: current.discounts, source: 'Confirmed receipts' }] });
    return findings;
}

async function getSalesAnalysis(req, days = 30) {
    const base = scopeFor(req); const end = new Date(); const start = new Date(end.getTime() - Math.min(Number(days) || 30, 365) * 86400000);
    const match = { ...base, createdAt: { $gte: start, $lt: end } };
    const [byCashier, byProduct, status, byBranch, dailySales, confirmedFaults, duplicatePayments, receiptPostingReconciliation, refundsByCashier] = await Promise.all([
        Receipt.aggregate([{ $match: { ...match, status: 'finalized', paymentStatus: 'confirmed' } }, { $group: { _id: '$soldBy', name: { $first: '$soldByName' }, receipts: { $sum: 1 }, revenue: { $sum: NET_SALES }, discounts: { $sum: '$totalDiscount' }, grossSales: { $sum: { $ifNull: ['$subtotal', '$totalAmount'] } } } }, { $sort: { revenue: -1 } }]),
        Receipt.aggregate([{ $match: { ...match, status: 'finalized', paymentStatus: 'confirmed' } }, { $unwind: '$items' }, { $group: { _id: '$items.inventoryItem', name: { $first: '$items.itemName' }, units: { $sum: '$items.quantity' }, revenue: { $sum: { $max: [0, { $subtract: [{ $subtract: [{ $multiply: ['$items.quantity', '$items.unitPrice'] }, { $ifNull: ['$items.discount', 0] }] }, { $ifNull: ['$items.tax', 0] }] }] } }, discounts: { $sum: '$items.discount' }, grossSales: { $sum: { $multiply: ['$items.quantity', '$items.unitPrice'] } } } }, { $project: { name: 1, units: 1, revenue: 1, discounts: 1, discountRatePercent: { $cond: [{ $gt: ['$grossSales', 0] }, { $multiply: [{ $divide: ['$discounts', '$grossSales'] }, 100] }, 0] } } }, { $sort: { revenue: -1 } }, { $limit: 100 }]),
        Receipt.aggregate([{ $match: { ...match } }, { $group: { _id: { status: '$status', paymentStatus: '$paymentStatus' }, count: { $sum: 1 }, amount: { $sum: '$totalAmount' }, refundAmount: { $sum: '$refund.refundAmount' } } }]),
        Receipt.aggregate([{ $match: { ...match, status: 'finalized', paymentStatus: 'confirmed' } }, { $group: { _id: '$branch', receipts: { $sum: 1 }, revenue: { $sum: NET_SALES }, costOfSales: { $sum: '$totalCost' }, grossProfit: { $sum: RECEIPT_GROSS_PROFIT } } }, { $sort: { revenue: -1 } }]),
        Receipt.aggregate([{ $match: { ...match, status: 'finalized', paymentStatus: 'confirmed' } }, { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, receipts: { $sum: 1 }, revenue: { $sum: NET_SALES }, grossProfit: { $sum: RECEIPT_GROSS_PROFIT } } }, { $sort: { _id: 1 } }]),
        AIReceiptInvestigation.aggregate([{ $match: { ...base, transactionDate: { $gte: start, $lt: end }, inspectionStatus: 'inspected', faultStatus: 'confirmed_faulty', employee: { $ne: null } } }, { $group: { _id: '$employee', confirmedFaultyReceipts: { $sum: 1 } } }]),
        Receipt.aggregate([{ $match: { ...match, status: 'finalized', paymentStatus: 'confirmed', 'paymentDetails.transactionId': { $nin: ['', null] } } }, { $group: { _id: { transactionId: '$paymentDetails.transactionId', paymentMethod: '$paymentMethod', bankName: '$paymentDetails.bankName', mobileMoneyProvider: '$paymentDetails.mobileMoneyProvider' }, receipts: { $sum: 1 }, receiptIds: { $push: '$receiptId' }, amount: { $sum: '$totalAmount' } } }, { $match: { receipts: { $gt: 1 } } }, { $limit: 100 }]).catch(() => []),
        Receipt.aggregate([
            { $match: { ...match, status: 'finalized', paymentStatus: 'confirmed' } },
            { $lookup: { from: JournalEntry.collection.name, localField: '_id', foreignField: 'sourceReceipt', as: 'journalEntries' } },
            { $group: { _id: null, confirmedReceipts: { $sum: 1 }, receiptsWithJournalEntry: { $sum: { $cond: [{ $in: [['posted', 'reversed'], '$journalEntries.status'] }, 1, 0] } }, receiptsMissingJournalEntry: { $sum: { $cond: [{ $in: [['posted', 'reversed'], '$journalEntries.status'] }, 0, 1] } }, missingReceiptIds: { $push: { $cond: [{ $in: [['posted', 'reversed'], '$journalEntries.status'] }, null, { id: '$_id', receiptNumber: '$receiptId' }] } } } },
            { $project: { _id: 0, confirmedReceipts: 1, receiptsWithJournalEntry: 1, receiptsMissingJournalEntry: 1, missingReceiptIds: { $slice: [{ $filter: { input: '$missingReceiptIds', as: 'receipt', cond: { $ne: ['$$receipt', null] } } }, 50] } } }
        ]).catch(() => []),
        Receipt.aggregate([{ $match: { ...match, status: 'refunded' } }, { $group: { _id: '$soldBy', name: { $first: '$soldByName' }, refundedReceipts: { $sum: 1 }, refundAmount: { $sum: { $ifNull: ['$refund.refundAmount', 0] } }, refundedItems: { $sum: { $size: { $ifNull: ['$refund.itemsRefunded', []] } } } } }, { $sort: { refundAmount: -1 } }, { $limit: 100 }]).catch(() => [])
    ]);
    const faultsByCashier = new Map(confirmedFaults.map(row => [String(row._id), row.confirmedFaultyReceipts]));
    const cashierResults = byCashier.map(row => {
        // Older aggregate fixtures/records may not expose subtotal. When the
        // net revenue and recorded discount are available, reconstruct the
        // pre-discount basis rather than silently reporting a zero rate.
        const grossSales = Number(row.grossSales) || (Number(row.revenue) + Number(row.discounts || 0));
        return { ...row, grossSales, discountRatePercent: grossSales ? Math.round(Number(row.discounts || 0) / grossSales * 10000) / 100 : 0, confirmedFaultyReceipts: faultsByCashier.get(String(row._id)) || 0 };
    });
    const confirmedRevenue = cashierResults.reduce((sum, row) => sum + (Number(row.revenue) || 0), 0);
    const confirmedGrossSales = cashierResults.reduce((sum, row) => sum + (Number(row.grossSales) || 0), 0);
    const confirmedDiscounts = cashierResults.reduce((sum, row) => sum + (Number(row.discounts) || 0), 0);
    const postingStatus = receiptPostingReconciliation[0] || { confirmedReceipts: 0, receiptsWithJournalEntry: 0, receiptsMissingJournalEntry: 0, missingReceiptIds: [] };
    const discountRatePercent = confirmedGrossSales ? Math.round(confirmedDiscounts / confirmedGrossSales * 10000) / 100 : 0;
    const refundAmount = status.filter(row => row._id.status === 'refunded').reduce((sum, row) => sum + (Number(row.refundAmount) || 0), 0);
    return { type: 'calculation', period: { start, end }, byCashier: cashierResults, byProduct, status, byBranch, dailySales, discountRatePercent, revenueBasis: 'Receipt subtotal less discounts and recorded tax. Transaction amount includes the amount payable, including tax.', discountAnalysis: { totalDiscounts: confirmedDiscounts, ratePercentOfPreDiscountSales: discountRatePercent, reviewThresholdPercent: 20, cashiersAtOrAboveReviewThreshold: cashierResults.filter(row => row.discountRatePercent >= 20).map(row => ({ employee: row.name, receipts: row.receipts, discountRatePercent: row.discountRatePercent, discountAmount: row.discounts })), note: 'The 20% share of pre-discount sales is a general review threshold and should be assessed against the company discount policy. It is a review signal, not a policy breach or evidence of misconduct.' }, refundAmount, refundsByCashier: refundsByCashier || [], duplicatePayments: duplicatePayments || [], reconciliation: { duplicatePaymentTransactions: (duplicatePayments || []).length, confirmedReceipts: postingStatus.confirmedReceipts, receiptsWithJournalEntry: postingStatus.receiptsWithJournalEntry, receiptsMissingJournalEntry: postingStatus.receiptsMissingJournalEntry, missingReceiptIds: postingStatus.missingReceiptIds.filter(Boolean), note: 'Receipt-to-ledger reconciliation checks finalized, payment-confirmed receipts against posted or reversed journal entries for the same source receipt. Missing postings are review items and are not automatically repaired. Duplicate transaction review groups use transaction ID, payment method and recorded provider/bank context; they remain review signals, not proof of duplicate charges.' }, note: 'Only finalized and payment-confirmed sales are treated as revenue. Discount rates use recorded discount divided by pre-discount sales; cashier comparisons are review signals. Status breakdown separately includes cancelled, refunded and unconfirmed records; refunds by cashier and item count use recorded refunded receipt data. Cashier fault counts include only receipts explicitly confirmed faulty by an authorised investigation and are operational history, not evidence of intent or misconduct.' };
}

async function getSalesTargetAnalysis(req, period) {
    const end = new Date(); const selectedPeriod = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(period || '')) ? String(period) : `${end.getUTCFullYear()}-${String(end.getUTCMonth() + 1).padStart(2, '0')}`;
    const [target, actual] = await Promise.all([
        SalesTarget.findOne({ company: req.user.company, period: selectedPeriod, ...(scopeFor(req).branch ? { branch: scopeFor(req).branch } : { branch: null }) }).lean(),
        Receipt.aggregate([{ $match: { ...scopeFor(req), status: 'finalized', paymentStatus: 'confirmed', createdAt: { $gte: new Date(`${selectedPeriod}-01T00:00:00.000Z`), $lt: new Date(new Date(`${selectedPeriod}-01T00:00:00.000Z`).setUTCMonth(new Date(`${selectedPeriod}-01T00:00:00.000Z`).getUTCMonth() + 1)) } } }, { $group: { _id: null, revenue: { $sum: NET_SALES }, receipts: { $sum: 1 }, grossProfit: { $sum: RECEIPT_GROSS_PROFIT } } }])
    ]);
    const result = actual[0] || { revenue: 0, receipts: 0, grossProfit: 0 };
    const variance = key => target?.[key] == null ? null : Math.round((Number(result[key]) - Number(target[key])) * 100) / 100;
    return { type: 'calculation', period: selectedPeriod, target: target || null, actual: result, variance: { revenue: variance('revenue'), receipts: variance('receipts'), grossProfit: variance('grossProfit') }, note: target ? 'Actuals use finalized, payment-confirmed receipts in the target month. Variance is actual minus target; it is not a forecast.' : 'No explicit sales target is configured for this period.' };
}

async function getFinancialAnalysis(req, days = 30) {
    const base = scopeFor(req); const end = new Date(); const start = new Date(end.getTime() - Math.min(Number(days) || 30, 365) * 86400000);
    const canViewLoans = req.user.role === 'employer' || (req.user.delegatedPermissions || []).some(permission => permission.enabled && permission.key === 'accounting.loans_view');
    const flowTypes = ['income', 'credit_sale', 'credit_payment', ...(canViewLoans ? ['loan_received', 'loan_repayment', 'loan_issued', 'loan_recovered'] : [])];
    const [expenses, purchases, sales, cashAccounts, recordedFlows, reconciliations, ledgerRows, postedJournalEntryCount, outstandingFlows, subledgerBalances, accountingPostingRows, ledgerBalanceValidation] = await Promise.all([
        AccountingEntry.aggregate([{ $match: { ...base, status: 'approved', date: { $gte: start, $lt: end }, type: { $in: ['expense', 'operating_expense'] } } }, { $group: { _id: '$category', total: { $sum: '$amount' }, count: { $sum: 1 } } }, { $sort: { total: -1 } }]),
        PreRecord.aggregate([{ $match: { ...base, status: 'confirmed', purchaseDate: { $gte: start, $lt: end } } }, { $group: { _id: '$supplier.name', total: { $sum: '$totalCost' }, count: { $sum: 1 } } }, { $sort: { total: -1 } }]),
        Receipt.aggregate([{ $match: { ...base, status: 'finalized', paymentStatus: 'confirmed', createdAt: { $gte: start, $lt: end } } }, { $group: { _id: null, revenue: { $sum: NET_SALES }, costOfSales: { $sum: '$totalCost' }, grossProfit: { $sum: RECEIPT_GROSS_PROFIT } } }]),
        LedgerAccount.find({ company: req.user.company, isActive: true, type: 'asset', $or: [{ code: { $in: ['1000', '1010'] } }, { name: { $regex: 'cash|bank', $options: 'i' } }] }).select('code name').lean(),
        AccountingEntry.aggregate([
            { $match: { ...base, status: 'approved', date: { $gte: start, $lt: end }, type: { $in: [...flowTypes, 'expense'] } } },
            { $group: { _id: '$type', amount: { $sum: '$amount' }, entries: { $sum: 1 } } },
            { $sort: { _id: 1 } }
        ]),
        BankReconciliation.aggregate([
            { $match: { company: req.user.company, statementStart: { $lt: end }, statementEnd: { $gte: start } } },
            { $group: { _id: '$status', count: { $sum: 1 }, difference: { $sum: '$difference' }, matchedMovement: { $sum: '$matchedMovement' } } }
        ]).catch(() => []),
        JournalEntry.aggregate([
            { $match: { ...base, status: 'posted', entryDate: { $lt: end } } },
            { $unwind: '$lines' },
            { $lookup: { from: LedgerAccount.collection.name, localField: 'lines.account', foreignField: '_id', as: 'account' } },
            { $unwind: '$account' },
            { $group: { _id: { code: '$lines.accountCode', name: '$lines.accountName', type: '$account.type' }, debit: { $sum: '$lines.debit' }, credit: { $sum: '$lines.credit' }, openingDebit: { $sum: { $cond: [{ $lt: ['$entryDate', start] }, '$lines.debit', 0] } }, openingCredit: { $sum: { $cond: [{ $lt: ['$entryDate', start] }, '$lines.credit', 0] } }, periodDebit: { $sum: { $cond: [{ $and: [{ $gte: ['$entryDate', start] }, { $lt: ['$entryDate', end] }] }, '$lines.debit', 0] } }, periodCredit: { $sum: { $cond: [{ $and: [{ $gte: ['$entryDate', start] }, { $lt: ['$entryDate', end] }] }, '$lines.credit', 0] } }, entries: { $addToSet: '$_id' } } },
            { $project: { code: '$_id.code', name: '$_id.name', type: '$_id.type', debit: 1, credit: 1, openingDebit: 1, openingCredit: 1, periodDebit: 1, periodCredit: 1, entries: { $size: '$entries' } } },
            { $sort: { code: 1 } }
        ]).catch(() => []),
        JournalEntry.countDocuments({ ...base, status: 'posted', entryDate: { $lt: end } }).catch(() => 0),
        AccountingEntry.aggregate([
            { $match: { ...base, status: 'approved', date: { $lt: end }, type: { $in: ['credit_sale', 'credit_payment', ...(canViewLoans ? ['loan_received', 'loan_repayment', 'loan_issued', 'loan_recovered'] : [])] } } },
            { $group: { _id: '$type', amount: { $sum: '$amount' }, entries: { $sum: 1 } } }
        ]).catch(() => []),
        SubledgerEntry.aggregate([
            { $match: { ...base, date: { $lt: end } } },
            { $group: { _id: '$partyType', balance: { $sum: { $cond: [{ $eq: ['$partyType', 'customer'] }, { $subtract: ['$debit', '$credit'] }, { $subtract: ['$credit', '$debit'] }] } }, entries: { $sum: 1 } } }
        ]).catch(() => []),
        AccountingEntry.aggregate([
            { $match: { ...base, status: 'approved', date: { $gte: start, $lt: end }, type: { $in: Object.keys(SOURCE_POSTINGS) } } },
            { $lookup: { from: JournalEntry.collection.name, localField: '_id', foreignField: 'sourceAccountingEntry', as: 'journalEntries' } },
            { $group: { _id: null, eligibleEntries: { $sum: 1 }, entriesWithJournal: { $sum: { $cond: [{ $in: [['posted', 'reversed'], '$journalEntries.status'] }, 1, 0] } }, entriesMissingJournal: { $sum: { $cond: [{ $in: [['posted', 'reversed'], '$journalEntries.status'] }, 0, 1] } }, missing: { $push: { $cond: [{ $in: [['posted', 'reversed'], '$journalEntries.status'] }, null, { id: '$_id', type: '$type', reference: '$reference', amount: '$amount' }] } } } },
            { $project: { _id: 0, eligibleEntries: 1, entriesWithJournal: 1, entriesMissingJournal: 1, missing: { $slice: [{ $filter: { input: '$missing', as: 'entry', cond: { $ne: ['$$entry', null] } } }, 50] } } }
        ]).catch(() => []),
        JournalEntry.aggregate([
            { $match: { ...base, status: 'posted', entryDate: { $lt: end } } },
            { $group: { _id: '$_id', totalDebit: { $first: '$totalDebit' }, totalCredit: { $first: '$totalCredit' } } },
            { $project: { difference: { $abs: { $subtract: ['$totalDebit', '$totalCredit'] } } } },
            { $match: { difference: { $gte: 0.01 } } },
            { $group: { _id: null, unbalancedEntries: { $sum: 1 }, absoluteDifference: { $sum: '$difference' } } }
        ]).catch(() => [])
    ]);
    const cashAccountCodes = cashAccounts.map(account => account.code);
    const cashJournalPipeline = [
        { $match: { ...base, status: 'posted', entryDate: { $gte: start, $lt: end } } },
        ...(!canViewLoans ? [
            { $lookup: { from: AccountingEntry.collection.name, localField: 'sourceAccountingEntry', foreignField: '_id', as: 'sourceAccounting' } },
            { $match: { $or: [{ sourceAccountingEntry: null }, { 'sourceAccounting.0.type': { $nin: ['loan_received', 'loan_repayment', 'loan_issued', 'loan_recovered'] } }] } }
        ] : []),
        { $unwind: '$lines' },
        { $match: { 'lines.accountCode': { $in: cashAccountCodes } } },
        { $group: { _id: null, cashIn: { $sum: '$lines.debit' }, cashOut: { $sum: '$lines.credit' }, journalLines: { $sum: 1 }, journalEntries: { $addToSet: '$_id' } } },
        { $project: { cashIn: 1, cashOut: 1, netMovement: { $subtract: ['$cashIn', '$cashOut'] }, journalLines: 1, journalEntries: { $size: '$journalEntries' } } }
    ];
    const cashFlowEntriesPipeline = [
        { $match: { ...base, status: 'posted', entryDate: { $gte: start, $lt: end } } },
        ...(!canViewLoans ? [
            { $lookup: { from: AccountingEntry.collection.name, localField: 'sourceAccountingEntry', foreignField: '_id', as: 'sourceAccounting' } },
            { $match: { $or: [{ sourceAccountingEntry: null }, { 'sourceAccounting.0.type': { $nin: ['loan_received', 'loan_repayment', 'loan_issued', 'loan_recovered'] } }] } }
        ] : []),
        { $unwind: '$lines' },
        { $lookup: { from: LedgerAccount.collection.name, localField: 'lines.account', foreignField: '_id', as: 'lineAccount' } },
        { $unwind: '$lineAccount' },
        { $group: { _id: '$_id', entryDate: { $first: '$entryDate' }, lines: { $push: { accountCode: '$lines.accountCode', debit: '$lines.debit', credit: '$lines.credit', account: { code: '$lineAccount.code', type: '$lineAccount.type', cashFlowCategory: '$lineAccount.cashFlowCategory' } } } } }
    ];
    const [cashMovementRows, cashFlowEntryRows] = await Promise.all([
        cashAccountCodes.length ? JournalEntry.aggregate(cashJournalPipeline) : Promise.resolve([]),
        cashAccountCodes.length ? JournalEntry.aggregate(cashFlowEntriesPipeline) : Promise.resolve([])
    ]);
    const operatingExpenses = expenses.reduce((sum, row) => sum + (Number(row.total) || 0), 0);
    const salesSummary = sales[0] || { revenue: 0, costOfSales: 0, grossProfit: 0 };
    const flows = Object.fromEntries(recordedFlows.map(row => [row._id, { amount: row.amount, entries: row.entries }]));
    const otherIncome = Number(flows.income?.amount || 0);
    const netProfit = Number(salesSummary.grossProfit || 0) + otherIncome - operatingExpenses;
    const ledgerIncome = (ledgerRows || []).filter(row => row.type === 'income').reduce((sum, row) => sum + Number(row.periodCredit || 0) - Number(row.periodDebit || 0), 0);
    const ledgerExpenses = (ledgerRows || []).filter(row => row.type === 'expense').reduce((sum, row) => sum + Number(row.periodDebit || 0) - Number(row.periodCredit || 0), 0);
    const ledgerNetProfit = Math.round((ledgerIncome - ledgerExpenses) * 100) / 100;
    const ledgerBalances = Object.fromEntries(['asset', 'liability', 'equity'].map(type => [type, (ledgerRows || []).filter(row => row.type === type).reduce((sum, row) => sum + (['asset'].includes(type) ? Number(row.debit || 0) - Number(row.credit || 0) : Number(row.credit || 0) - Number(row.debit || 0)), 0)]));
    const allFlows = Object.fromEntries(outstandingFlows.map(row => [row._id, { amount: row.amount, entries: row.entries }]));
    const subledger = Object.fromEntries(subledgerBalances.map(row => [row._id, { balance: Math.round(Number(row.balance || 0) * 100) / 100, entries: row.entries }]));
    const accountingPosting = accountingPostingRows[0] || { eligibleEntries: 0, entriesWithJournal: 0, entriesMissingJournal: 0, missing: [] };
    const balanceValidation = ledgerBalanceValidation[0] || { unbalancedEntries: 0, absoluteDifference: 0 };
    const liabilities = { customerReceivables: subledger.customer?.balance ?? (Number(allFlows.credit_sale?.amount || 0) - Number(allFlows.credit_payment?.amount || 0)), supplierPayables: subledger.supplier?.balance ?? null, customerReceivableBasis: subledger.customer ? 'customer subledger' : 'approved credit-sale entries; incomplete if those were not fully recorded', financingPayable: canViewLoans ? Number(allFlows.loan_received?.amount || 0) - Number(allFlows.loan_repayment?.amount || 0) : null, loansReceivable: canViewLoans ? Number(allFlows.loan_issued?.amount || 0) - Number(allFlows.loan_recovered?.amount || 0) : null, subledgerEntries: { customer: subledger.customer?.entries || 0, supplier: subledger.supplier?.entries || 0 } };
    const cashLedgerRows = (ledgerRows || []).filter(row => cashAccountCodes.includes(row.code));
    const closingCashBalance = cashAccountCodes.length ? cashLedgerRows.reduce((sum, row) => sum + Number(row.debit || 0) - Number(row.credit || 0), 0) : null;
    const openingCashBalance = cashAccountCodes.length ? cashLedgerRows.reduce((sum, row) => sum + Number(row.openingDebit || 0) - Number(row.openingCredit || 0), 0) : null;
    const cashFlowStatement = buildCashFlowStatement({ entries: cashFlowEntryRows || [], cashAccountCodes, closingCashBalance, openingCashBalance });
    const cashMovement = cashAccountCodes.length ? { available: true, accounts: cashAccounts.map(({ code, name }) => ({ code, name })), ...(cashMovementRows[0] || { cashIn: 0, cashOut: 0, netMovement: 0, journalEntries: 0 }), components: { recordedIncome: otherIncome, approvedExpenses: operatingExpenses, creditPayments: Number(flows.credit_payment?.amount || 0), financing: Number(flows.loan_received?.amount || 0) - Number(flows.loan_repayment?.amount || 0) } } : { available: false, reason: 'No active cash/bank asset accounts were found.' };
    return { type: 'calculation', period: { start, end }, expenses, purchases, sales: salesSummary, operatingExpenses, netProfit, ledgerStatement: { available: postedJournalEntryCount > 0, postedJournalEntryCount, periodIncome: Math.round(ledgerIncome * 100) / 100, periodExpenses: Math.round(ledgerExpenses * 100) / 100, netProfit: postedJournalEntryCount ? ledgerNetProfit : null, balances: ledgerBalances, accounts: ledgerRows || [], sourcePostingReconciliation: { approvedEligibleAccountingEntries: accountingPosting.eligibleEntries, entriesWithJournal: accountingPosting.entriesWithJournal, entriesMissingJournal: accountingPosting.entriesMissingJournal, missing: accountingPosting.missing || [] }, balanceValidation: { unbalancedEntries: balanceValidation.unbalancedEntries, absoluteDifference: Math.round(Number(balanceValidation.absoluteDifference || 0) * 100) / 100 }, basis: 'Posted double-entry journal lines only; all-time balances use all posted entries before period end.' }, profitability: { grossMarginPercent: salesSummary.revenue ? Math.round(Number(salesSummary.grossProfit || 0) / Number(salesSummary.revenue) * 10000) / 100 : 0, netMarginPercent: salesSummary.revenue ? Math.round(netProfit / Number(salesSummary.revenue) * 10000) / 100 : 0 }, liabilities, reconciliation: { records: reconciliations || [], unreconciledStatements: (reconciliations || []).filter(row => row._id === 'draft').reduce((sum, row) => sum + row.count, 0), difference: (reconciliations || []).reduce((sum, row) => sum + (Number(row.difference) || 0), 0) }, operatingResultBeforeOtherIncomeAndExpenses: salesSummary.grossProfit - operatingExpenses, recordedAccountingFlows: flows, cashMovement, cashFlowStatement, note: 'The sales-based net profit estimate uses confirmed receipt gross profit plus approved income entries minus approved operating expenses. The separate ledger statement uses posted double-entry journal lines only and may be incomplete if source transactions were not posted. Customer and supplier balances use their subledgers when present; historical balances are incomplete if transactions were not posted to those ledgers. Balance-sheet totals include only posted journal history and depend on opening balances and complete account coding. The cash-flow statement classifies posted cash journal movements using configured account categories and clearly exposes unclassified flows and a cash-balance reconciliation; missing postings, opening balances or account classifications can still make it incomplete. Accountant review remains necessary.' };
}

async function getSubledgerAging(req) {
    const base = scopeFor(req); const now = new Date();
    const addBalanceAndAge = [
        { $addFields: { balance: { $cond: [{ $eq: ['$partyType', 'customer'] }, { $subtract: ['$debit', '$credit'] }, { $subtract: ['$credit', '$debit'] }] }, ageDays: { $max: [0, { $floor: { $divide: [{ $subtract: [now, { $ifNull: ['$dueDate', '$date'] }] }, 86400000] } }] } } },
        { $addFields: { bucket: { $switch: { branches: [{ case: { $eq: ['$ageDays', 0] }, then: 'current' }, { case: { $lte: ['$ageDays', 30] }, then: 'days1to30' }, { case: { $lte: ['$ageDays', 60] }, then: 'days31to60' }, { case: { $lte: ['$ageDays', 90] }, then: 'days61to90' }], default: 'over90' } } } }
    ];
    const [bucketRows, partyRows, entryCount] = await Promise.all([
        SubledgerEntry.aggregate([{ $match: base }, ...addBalanceAndAge, { $group: { _id: { partyType: '$partyType', bucket: '$bucket' }, balance: { $sum: '$balance' } } }]),
        SubledgerEntry.aggregate([{ $match: base }, ...addBalanceAndAge, { $group: { _id: { partyType: '$partyType', party: { $cond: [{ $eq: ['$partyType', 'customer'] }, { $ifNull: ['$customer', 'unassigned-customer'] }, { $ifNull: ['$supplierName', 'unassigned-supplier'] }] } }, balance: { $sum: '$balance' }, oldestDays: { $max: '$ageDays' }, entries: { $sum: 1 } } }, { $sort: { balance: -1 } }, { $limit: 1000 }]),
        SubledgerEntry.countDocuments(base)
    ]);
    const buckets = { customer: { current: 0, days1to30: 0, days31to60: 0, days61to90: 0, over90: 0 }, supplier: { current: 0, days1to30: 0, days31to60: 0, days61to90: 0, over90: 0 } };
    for (const row of bucketRows) if (buckets[row._id.partyType]) buckets[row._id.partyType][row._id.bucket] = Math.round(Number(row.balance || 0) * 100) / 100;
    const parties = (partyRows || []).map(row => ({ partyType: row._id.partyType, party: String(row._id.party), balance: Math.round(Number(row.balance || 0) * 100) / 100, oldestDays: row.oldestDays, entries: row.entries }));
    const customer = parties.filter(row => row.partyType === 'customer'); const supplier = parties.filter(row => row.partyType === 'supplier');
    return { type: 'calculation', asOf: now, entries: entryCount, displayedPartyLimit: 1000, customerReceivables: { total: Object.values(buckets.customer).reduce((sum, value) => sum + value, 0), buckets: buckets.customer, parties: customer }, supplierPayables: { total: Object.values(buckets.supplier).reduce((sum, value) => sum + value, 0), buckets: buckets.supplier, parties: supplier }, note: 'Aging uses base-currency subledger balances and due dates. Aggregate totals cover all entries; the party detail list is limited to the 1,000 largest balances. Opening balances, tax treatment, disputed items and accountant-approved adjustments must still be reviewed.' };
}

async function getInventoryAnalysis(req, days = 30) {
    const base = scopeFor(req); const end = new Date(); const start = new Date(end.getTime() - Math.min(Number(days) || 30, 365) * 86400000);
    const [items, movement, operationalMovements, inbound] = await Promise.all([
        Inventory.find({ ...base, isActive: true }).select('name itemCode quantity reorderPoint safetyStock leadTimeDays expiryDate unit unitCost').sort({ name: 1 }).limit(5000).lean(),
        Receipt.aggregate([{ $match: { ...base, status: 'finalized', paymentStatus: 'confirmed', createdAt: { $gte: start, $lt: end } } }, { $unwind: '$items' }, { $group: { _id: '$items.inventoryItem', units: { $sum: '$items.quantity' } } }]),
        Inventory.aggregate([{ $match: { ...base, isActive: true } }, { $unwind: '$movements' }, { $match: { 'movements.timestamp': { $gte: start, $lt: end } } }, { $group: { _id: '$movements.type', operations: { $sum: 1 }, netQuantity: { $sum: '$movements.quantity' }, absoluteQuantity: { $sum: { $abs: '$movements.quantity' } } } }, { $sort: { operations: -1 } }]),
        PreRecord.aggregate([{ $match: { ...base, status: { $in: ['pending', 'confirming'] } } }, { $unwind: '$items' }, { $group: { _id: '$items.itemCode', quantity: { $sum: '$items.quantity' }, records: { $sum: 1 }, nextDelivery: { $min: '$expectedDeliveryDate' }, lateRecords: { $sum: { $cond: [{ $and: [{ $ne: ['$expectedDeliveryDate', null] }, { $lt: ['$expectedDeliveryDate', end] }] }, 1, 0] } } } }])
    ]);
    const usage = new Map(movement.map(row => [String(row._id), row.units]));
    const inboundByCode = new Map(inbound.map(row => [String(row._id), row]));
    const expiryCutoff = new Date(end.getTime() + 30 * 86400000);
    const enriched = items.map(item => {
        const inboundRow = inboundByCode.get(String(item.itemCode)); const unitsSold = usage.get(String(item._id)) || 0;
        const dailyDemand = unitsSold / Math.max(1, Number(days) || 30);
        const expiryStatus = !item.expiryDate ? 'not_recorded' : item.expiryDate < end ? 'expired' : item.expiryDate <= expiryCutoff ? 'expiring_soon' : 'valid';
        // Inventory records carry one item-level expiry date. Treat the full record as expired when that date has passed.
        const expiredQuantity = expiryStatus === 'expired' ? Math.max(0, Number(item.quantity) || 0) : 0;
        const sellableQuantity = Math.max(0, (Number(item.quantity) || 0) - expiredQuantity);
        const daysRemaining = dailyDemand > 0 ? Math.round((sellableQuantity / dailyDemand) * 100) / 100 : null;
        return { ...item, expiredQuantity, sellableQuantity, unitsSold, averageDailyDemand: Math.round(dailyDemand * 100) / 100, daysRemaining, inboundQuantity: inboundRow?.quantity || 0, inboundRecords: inboundRow?.records || 0, lateInboundRecords: inboundRow?.lateRecords || 0, nextExpectedDelivery: inboundRow?.nextDelivery || null, stockValue: (item.quantity || 0) * (item.unitCost || 0), sellableStockValue: sellableQuantity * (item.unitCost || 0), expiryStatus, status: sellableQuantity <= 0 ? 'out_of_stock' : sellableQuantity <= (item.reorderPoint || 0) ? 'low_stock' : usage.has(String(item._id)) ? 'moving' : 'slow_moving' };
    });
    return { type: 'calculation', period: { start, end }, lowStock: enriched.filter(i => i.status === 'low_stock'), outOfStock: enriched.filter(i => i.status === 'out_of_stock'), expiringSoon: enriched.filter(i => ['expired', 'expiring_soon'].includes(i.expiryStatus)), inboundAtRisk: enriched.filter(i => i.lateInboundRecords > 0), fastMoving: enriched.filter(i => i.unitsSold >= 10).sort((a,b) => b.unitsSold-a.unitsSold).slice(0,100), slowMoving: enriched.filter(i => i.status === 'slow_moving').slice(0,100), operationalMovements, note: 'Sales movement is calculated from finalized confirmed receipts, operational movement totals come from append-only inventory movements, expiry status uses recorded item-level dates, and inbound risk uses scheduled purchase delivery dates. Where an item record has expired, its entire quantity is excluded from sellable stock; batch quantities cannot be separated unless represented as separate inventory records. No stock quantity is changed.' };
}

async function getStockDistributionAnalysis(req, days = 30) {
    const company = req.user.company; const start = new Date(Date.now() - Math.min(Number(days) || 30, 365) * 86400000);
    const [stock, demand] = await Promise.all([
        Inventory.aggregate([{ $match: { company, isActive: true } }, { $group: { _id: { branch: '$branch', itemCode: '$itemCode', itemName: '$name' }, quantity: { $sum: '$quantity' }, reorderPoint: { $max: '$reorderPoint' }, safetyStock: { $max: '$safetyStock' }, leadTimeDays: { $max: '$leadTimeDays' }, expiryDates: { $push: '$expiryDate' }, expiryLots: { $push: { date: '$expiryDate', quantity: '$quantity' } } } }]),
        Receipt.aggregate([{ $match: { company, status: 'finalized', paymentStatus: 'confirmed', createdAt: { $gte: start } } }, { $unwind: '$items' }, { $group: { _id: { branch: '$branch', itemCode: '$items.itemCode', itemName: '$items.itemName' }, unitsSold: { $sum: '$items.quantity' } } }])
    ]);
    const horizonDays = Math.max(1, Number(days) || 30); const expiryWindowEnd = new Date(Date.now() + 30 * 86400000);
    const demandMap = new Map((demand || []).map(row => [`${String(row._id.branch)}:${row._id.itemCode}`, row.unitsSold]));
    const byItem = new Map();
    for (const row of stock || []) {
        const key = row._id.itemCode; const branchKey = String(row._id.branch); const quantity = Number(row.quantity) || 0;
        const unitsSold = Number(demandMap.get(`${branchKey}:${key}`) || 0); const dailyDemand = unitsSold / horizonDays;
        const leadTimeDays = Math.max(0, Number(row.leadTimeDays) || 0); const reorderPoint = Math.max(0, Number(row.reorderPoint) || 0); const safetyStock = Math.max(0, Number(row.safetyStock) || 0);
        const expiryLots = Array.isArray(row.expiryLots) ? row.expiryLots : (row.expiryDates || []).map(date => ({ date, quantity: row.expiryDates?.length === 1 ? quantity : 0 }));
        const expiredQuantity = Math.min(quantity, expiryLots.reduce((sum, lot) => { const date = lot.date ? new Date(lot.date) : null; return date && Number.isFinite(date.getTime()) && date < new Date() ? sum + Math.max(0, Number(lot.quantity) || 0) : sum; }, 0));
        const expiringQuantity = Math.min(quantity - expiredQuantity, expiryLots.reduce((sum, lot) => { const date = lot.date ? new Date(lot.date) : null; return date && Number.isFinite(date.getTime()) && date >= new Date() && date <= expiryWindowEnd ? sum + Math.max(0, Number(lot.quantity) || 0) : sum; }, 0));
        const sellableQuantity = Math.max(0, quantity - expiredQuantity);
        const expiryDate = expiryLots.map(lot => lot.date ? new Date(lot.date) : null).filter(value => value && Number.isFinite(value.getTime()) && value >= new Date()).sort((a, b) => a - b)[0] || null;
        const daysToExpiry = expiryDate ? Math.ceil((expiryDate.getTime() - Date.now()) / 86400000) : null;
        const expiryStatus = daysToExpiry === null ? 'not_recorded' : daysToExpiry < 0 ? 'expired' : expiryDate <= expiryWindowEnd ? 'expiring_soon' : 'valid';
        const targetStock = Math.max(reorderPoint, safetyStock, dailyDemand * leadTimeDays);
        const item = byItem.get(key) || { itemCode: key, itemName: row._id.itemName, branches: [] };
        const surplus = Math.max(0, sellableQuantity - targetStock); const shortage = Math.max(0, targetStock - sellableQuantity);
        item.branches.push({ branch: row._id.branch, quantity, expiredQuantity, expiringQuantity, sellableQuantity, unitsSold, averageDailyDemand: Math.round(dailyDemand * 100) / 100, reorderPoint, safetyStock, leadTimeDays, targetStock: Math.round(targetStock * 100) / 100, surplus, shortage, remainingSurplus: surplus, remainingShortage: shortage, expiryDate, daysToExpiry, expiryStatus });
        byItem.set(key, item);
    }
    const recommendations = [];
    for (const item of byItem.values()) {
        const donors = item.branches.filter(branch => branch.remainingSurplus > 0 && branch.expiryStatus !== 'expired').sort((a, b) => (a.expiryStatus === 'expiring_soon' ? 0 : 1) - (b.expiryStatus === 'expiring_soon' ? 0 : 1) || (a.daysToExpiry ?? Infinity) - (b.daysToExpiry ?? Infinity) || b.remainingSurplus - a.remainingSurplus);
        const recipients = item.branches.filter(branch => branch.remainingShortage > 0).sort((a, b) => b.averageDailyDemand - a.averageDailyDemand);
        for (const recipient of recipients) {
            const donor = donors.find(candidate => candidate.remainingSurplus > 0 && String(candidate.branch) !== String(recipient.branch));
            if (!donor) break;
            const demandBeforeExpiry = donor.expiryStatus === 'expiring_soon' ? recipient.averageDailyDemand * Math.max(0, donor.daysToExpiry) : Infinity;
            const expiryAvailable = donor.expiryStatus === 'expiring_soon' ? donor.expiringQuantity : Infinity;
            const quantity = Math.floor(Math.min(donor.remainingSurplus, expiryAvailable, recipient.remainingShortage, demandBeforeExpiry));
            if (quantity < 1) continue;
            recommendations.push({ itemCode: item.itemCode, itemName: item.itemName, fromBranch: donor.branch, toBranch: recipient.branch, suggestedQuantity: quantity, expiryStatus: donor.expiryStatus, daysToExpiry: donor.daysToExpiry, reason: donor.expiryStatus === 'expiring_soon' ? 'Prioritise a transfer to a branch with recorded demand before the item-level expiry date.' : 'Forecast demand and recorded stock indicate a possible balancing transfer.' });
            donor.remainingSurplus -= quantity; recipient.remainingShortage -= quantity;
            if (donor.expiryStatus === 'expiring_soon') donor.expiringQuantity -= quantity;
        }
    }
    return { type: 'recommendation', period: { start, end: new Date() }, items: [...byItem.values()], recommendations, note: 'Recommendations use recorded branch stock, confirmed sales, reorder/safety stock, configured lead time and item-level expiry dates. Expired quantities are excluded from sellable stock and transfers; near-expiry suggestions are limited by recipient demand before expiry. Expiry calculations depend on per-record expiry data and cannot split batches represented by one inventory record. Pending purchases are not included in this distribution calculation, and no transfer or adjustment is executed.' };
}

module.exports = { getSnapshot, getCalendarComparison, buildCalendarPeriods, getFindings, getSalesAnalysis, getSalesTargetAnalysis, getFinancialAnalysis, getSubledgerAging, getInventoryAnalysis, getStockDistributionAnalysis, scopeFor, percentChange };
