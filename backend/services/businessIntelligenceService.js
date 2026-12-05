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
        const [sales, expenses, purchases, stock] = await Promise.all([
            Receipt.aggregate([
                { $match: { ...base, status: 'finalized', paymentStatus: 'confirmed', createdAt: { $gte: periodStart, $lt: periodEnd } } },
                { $group: { _id: null, receipts: { $sum: 1 }, revenue: { $sum: '$totalAmount' }, cost: { $sum: '$totalCost' }, profit: { $sum: '$totalProfit' }, discounts: { $sum: '$totalDiscount' } } }
            ]),
            AccountingEntry.aggregate([
                { $match: { ...accountingBase, date: { $gte: periodStart, $lt: periodEnd }, type: { $in: ['expense', 'operating_expense'] } } },
                { $group: { _id: null, total: { $sum: '$amount' }, count: { $sum: 1 } } }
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
        return {
            start: periodStart, end: periodEnd,
            receipts: s.receipts, revenue: s.revenue, costOfSales: s.cost, grossProfit: s.profit,
            grossMarginPercent: s.revenue ? Math.round((s.profit / s.revenue) * 10000) / 100 : null,
            discounts: s.discounts, expenses: expenses[0]?.total || 0, purchaseSpend: purchases[0]?.total || 0,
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
        grossMarginPercent: percentChange(current.grossMarginPercent || 0, previous.grossMarginPercent || 0)
    } : null;
    return { scope: { company: req.user.company, branch: base.branch || null }, current, previous, comparison, generatedAt: new Date() };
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
    if (comparison?.purchaseSpendPercent !== null && comparison?.purchaseSpendPercent !== undefined && comparison.purchaseSpendPercent >= anomalyPercent && comparison?.revenuePercent !== null && comparison?.revenuePercent !== undefined && comparison.revenuePercent <= 0) {
        findings.push({ kind: 'anomaly', priority: 'medium', title: 'Purchase spend rose while revenue did not', summary: `Confirmed purchase spend increased ${comparison.purchaseSpendPercent}% while revenue changed ${comparison.revenuePercent}% over equivalent periods. This co-occurrence does not establish a cause; review stock replenishment, purchase timing, sales mix and inventory on hand.`, evidence: [{ label: 'Purchase spend change', value: comparison.purchaseSpendPercent, source: 'Confirmed pre-recorded purchases' }, { label: 'Revenue change', value: comparison.revenuePercent, source: 'Finalized, payment-confirmed receipts' }] });
    }
    if (current.revenue && current.grossProfit < 0) findings.push({ kind: 'anomaly', priority: 'critical', title: 'Negative gross profit detected', summary: 'Recorded cost of sales exceeds recorded revenue for this period. Verify prices, costs, discounts and transaction records.', evidence: [{ label: 'Revenue', value: current.revenue, source: 'Receipts' }, { label: 'Gross profit', value: current.grossProfit, source: 'Receipts' }] });
    if (comparison?.expensePercent >= anomalyPercent && current.expenses > 0) findings.push({ kind: 'anomaly', priority: 'high', title: 'Operating expenses increased materially', summary: `Approved operating expenses increased ${comparison.expensePercent}% versus the equivalent previous period. This identifies a change, not its cause.`, evidence: [{ label: 'Change', value: comparison.expensePercent, source: 'Approved accounting entries' }, { label: 'Threshold', value: anomalyPercent, source: 'AI configuration' }] });
    if (comparison?.grossProfitPercent !== null && comparison?.grossProfitPercent <= -anomalyPercent && current.revenue > 0) findings.push({ kind: 'anomaly', priority: 'high', title: 'Gross profit declined materially', summary: `Gross profit fell ${Math.abs(comparison.grossProfitPercent)}% versus the equivalent previous period. Review item mix, cost updates, discounts and refunds.`, evidence: [{ label: 'Change', value: comparison.grossProfitPercent, source: 'Confirmed receipts' }] });
    if (current.grossMarginPercent !== null && current.grossMarginPercent < 0) findings.push({ kind: 'anomaly', priority: 'critical', title: 'Negative gross margin detected', summary: `Recorded gross margin is ${current.grossMarginPercent}%. Verify item costs, prices, discounts and tax treatment before relying on the result.`, evidence: [{ label: 'Gross margin', value: current.grossMarginPercent, source: 'Confirmed receipts' }] });
    if (current.discounts > current.revenue * 0.2 && current.revenue > 0) findings.push({ kind: 'anomaly', priority: 'medium', title: 'Discounts are a large share of sales', summary: `Recorded discounts are ${Math.round(current.discounts / current.revenue * 100)}% of revenue for this period. Review discount policy and approvals.`, evidence: [{ label: 'Discounts', value: current.discounts, source: 'Confirmed receipts' }, { label: 'Revenue', value: current.revenue, source: 'Confirmed receipts' }] });
    return findings;
}

async function getSalesAnalysis(req, days = 30) {
    const base = scopeFor(req); const end = new Date(); const start = new Date(end.getTime() - Math.min(Number(days) || 30, 365) * 86400000);
    const match = { ...base, createdAt: { $gte: start, $lt: end } };
    const [byCashier, byProduct, status, byBranch, dailySales, confirmedFaults, duplicatePayments] = await Promise.all([
        Receipt.aggregate([{ $match: { ...match, status: 'finalized', paymentStatus: 'confirmed' } }, { $group: { _id: '$soldBy', name: { $first: '$soldByName' }, receipts: { $sum: 1 }, revenue: { $sum: '$totalAmount' }, discounts: { $sum: '$totalDiscount' } } }, { $sort: { revenue: -1 } }]),
        Receipt.aggregate([{ $match: { ...match, status: 'finalized', paymentStatus: 'confirmed' } }, { $unwind: '$items' }, { $group: { _id: '$items.inventoryItem', name: { $first: '$items.itemName' }, units: { $sum: '$items.quantity' }, revenue: { $sum: '$items.totalPrice' } } }, { $sort: { revenue: -1 } }, { $limit: 100 }]),
        Receipt.aggregate([{ $match: { ...match } }, { $group: { _id: { status: '$status', paymentStatus: '$paymentStatus' }, count: { $sum: 1 }, amount: { $sum: '$totalAmount' }, refundAmount: { $sum: '$refund.refundAmount' } } }]),
        Receipt.aggregate([{ $match: { ...match, status: 'finalized', paymentStatus: 'confirmed' } }, { $group: { _id: '$branch', receipts: { $sum: 1 }, revenue: { $sum: '$totalAmount' }, costOfSales: { $sum: '$totalCost' }, grossProfit: { $sum: '$totalProfit' } } }, { $sort: { revenue: -1 } }]),
        Receipt.aggregate([{ $match: { ...match, status: 'finalized', paymentStatus: 'confirmed' } }, { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, receipts: { $sum: 1 }, revenue: { $sum: '$totalAmount' }, grossProfit: { $sum: '$totalProfit' } } }, { $sort: { _id: 1 } }]),
        AIReceiptInvestigation.aggregate([{ $match: { ...base, transactionDate: { $gte: start, $lt: end }, inspectionStatus: 'inspected', faultStatus: 'confirmed_faulty', employee: { $ne: null } } }, { $group: { _id: '$employee', confirmedFaultyReceipts: { $sum: 1 } } }]),
        Receipt.aggregate([{ $match: { ...match, status: 'finalized', paymentStatus: 'confirmed', 'paymentDetails.transactionId': { $nin: ['', null] } } }, { $group: { _id: '$paymentDetails.transactionId', receipts: { $sum: 1 }, receiptIds: { $push: '$receiptId' }, amount: { $sum: '$totalAmount' } } }, { $match: { receipts: { $gt: 1 } } }, { $limit: 100 }]).catch(() => [])
    ]);
    const faultsByCashier = new Map(confirmedFaults.map(row => [String(row._id), row.confirmedFaultyReceipts]));
    const cashierResults = byCashier.map(row => ({ ...row, confirmedFaultyReceipts: faultsByCashier.get(String(row._id)) || 0 }));
    const confirmedRevenue = cashierResults.reduce((sum, row) => sum + (Number(row.revenue) || 0), 0);
    const confirmedDiscounts = cashierResults.reduce((sum, row) => sum + (Number(row.discounts) || 0), 0);
    return { type: 'calculation', period: { start, end }, byCashier: cashierResults, byProduct, status, byBranch, dailySales, discountRatePercent: confirmedRevenue ? Math.round(confirmedDiscounts / confirmedRevenue * 10000) / 100 : 0, refundAmount: status.filter(row => row._id.status === 'refunded').reduce((sum, row) => sum + (Number(row.refundAmount) || 0), 0), duplicatePayments: duplicatePayments || [], reconciliation: { duplicatePaymentTransactions: (duplicatePayments || []).length, missingReceiptNumbers: 0, note: 'Receipt numbers are required and unique at the database level. Duplicate payment transaction IDs are review signals only and do not prove duplicate charges.' }, note: 'Only finalized and payment-confirmed sales are treated as revenue. Status breakdown separately includes cancelled, refunded and unconfirmed records; refunded amounts are taken from recorded refund fields. Cashier fault counts include only receipts explicitly confirmed faulty by an authorised investigation and are operational history, not evidence of intent or misconduct.' };
}

async function getSalesTargetAnalysis(req, period) {
    const end = new Date(); const selectedPeriod = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(period || '')) ? String(period) : `${end.getUTCFullYear()}-${String(end.getUTCMonth() + 1).padStart(2, '0')}`;
    const [target, actual] = await Promise.all([
        SalesTarget.findOne({ company: req.user.company, period: selectedPeriod, ...(scopeFor(req).branch ? { branch: scopeFor(req).branch } : { branch: null }) }).lean(),
        Receipt.aggregate([{ $match: { ...scopeFor(req), status: 'finalized', paymentStatus: 'confirmed', createdAt: { $gte: new Date(`${selectedPeriod}-01T00:00:00.000Z`), $lt: new Date(new Date(`${selectedPeriod}-01T00:00:00.000Z`).setUTCMonth(new Date(`${selectedPeriod}-01T00:00:00.000Z`).getUTCMonth() + 1)) } } }, { $group: { _id: null, revenue: { $sum: '$totalAmount' }, receipts: { $sum: 1 }, grossProfit: { $sum: '$totalProfit' } } }])
    ]);
    const result = actual[0] || { revenue: 0, receipts: 0, grossProfit: 0 };
    const variance = key => target?.[key] == null ? null : Math.round((Number(result[key]) - Number(target[key])) * 100) / 100;
    return { type: 'calculation', period: selectedPeriod, target: target || null, actual: result, variance: { revenue: variance('revenue'), receipts: variance('receipts'), grossProfit: variance('grossProfit') }, note: target ? 'Actuals use finalized, payment-confirmed receipts in the target month. Variance is actual minus target; it is not a forecast.' : 'No explicit sales target is configured for this period.' };
}

async function getFinancialAnalysis(req, days = 30) {
    const base = scopeFor(req); const end = new Date(); const start = new Date(end.getTime() - Math.min(Number(days) || 30, 365) * 86400000);
    const canViewLoans = req.user.role === 'employer' || (req.user.delegatedPermissions || []).some(permission => permission.enabled && permission.key === 'accounting.loans_view');
    const flowTypes = ['income', 'credit_sale', 'credit_payment', ...(canViewLoans ? ['loan_received', 'loan_repayment', 'loan_issued', 'loan_recovered'] : [])];
    const [expenses, purchases, sales, cashAccounts, recordedFlows, reconciliations] = await Promise.all([
        AccountingEntry.aggregate([{ $match: { ...base, status: 'approved', date: { $gte: start, $lt: end }, type: { $in: ['expense', 'operating_expense'] } } }, { $group: { _id: '$category', total: { $sum: '$amount' }, count: { $sum: 1 } } }, { $sort: { total: -1 } }]),
        PreRecord.aggregate([{ $match: { ...base, status: 'confirmed', purchaseDate: { $gte: start, $lt: end } } }, { $group: { _id: '$supplier.name', total: { $sum: '$totalCost' }, count: { $sum: 1 } } }, { $sort: { total: -1 } }]),
        Receipt.aggregate([{ $match: { ...base, status: 'finalized', paymentStatus: 'confirmed', createdAt: { $gte: start, $lt: end } } }, { $group: { _id: null, revenue: { $sum: '$totalAmount' }, costOfSales: { $sum: '$totalCost' }, grossProfit: { $sum: '$totalProfit' } } }]),
        LedgerAccount.find({ company: req.user.company, isActive: true, type: 'asset', $or: [{ code: { $in: ['1000', '1010'] } }, { name: { $regex: 'cash|bank', $options: 'i' } }] }).select('code name').lean(),
        AccountingEntry.aggregate([
            { $match: { ...base, status: 'approved', date: { $gte: start, $lt: end }, type: { $in: [...flowTypes, 'expense'] } } },
            { $group: { _id: '$type', amount: { $sum: '$amount' }, entries: { $sum: 1 } } },
            { $sort: { _id: 1 } }
        ]),
        BankReconciliation.aggregate([
            { $match: { company: req.user.company, statementStart: { $lt: end }, statementEnd: { $gte: start } } },
            { $group: { _id: '$status', count: { $sum: 1 }, difference: { $sum: '$difference' }, matchedMovement: { $sum: '$matchedMovement' } } }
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
    const cashMovementRows = cashAccountCodes.length ? await JournalEntry.aggregate(cashJournalPipeline) : [];
    const operatingExpenses = expenses.reduce((sum, row) => sum + (Number(row.total) || 0), 0);
    const salesSummary = sales[0] || { revenue: 0, costOfSales: 0, grossProfit: 0 };
    const flows = Object.fromEntries(recordedFlows.map(row => [row._id, { amount: row.amount, entries: row.entries }]));
    const otherIncome = Number(flows.income?.amount || 0);
    const netProfit = Number(salesSummary.grossProfit || 0) + otherIncome - operatingExpenses;
    const liabilities = { customerCreditOutstanding: Number(flows.credit_sale?.amount || 0) - Number(flows.credit_payment?.amount || 0), financingOutstanding: Number(flows.loan_received?.amount || 0) + Number(flows.loan_issued?.amount || 0) - Number(flows.loan_repayment?.amount || 0) - Number(flows.loan_recovered?.amount || 0) };
    const cashMovement = cashAccountCodes.length ? { available: true, accounts: cashAccounts.map(({ code, name }) => ({ code, name })), ...(cashMovementRows[0] || { cashIn: 0, cashOut: 0, netMovement: 0, journalEntries: 0 }), components: { recordedIncome: otherIncome, approvedExpenses: operatingExpenses, creditPayments: Number(flows.credit_payment?.amount || 0), financing: Number(flows.loan_received?.amount || 0) - Number(flows.loan_repayment?.amount || 0) } } : { available: false, reason: 'No active cash/bank asset accounts were found.' };
    return { type: 'calculation', period: { start, end }, expenses, purchases, sales: salesSummary, operatingExpenses, netProfit, profitability: { grossMarginPercent: salesSummary.revenue ? Math.round(Number(salesSummary.grossProfit || 0) / Number(salesSummary.revenue) * 10000) / 100 : 0, netMarginPercent: salesSummary.revenue ? Math.round(netProfit / Number(salesSummary.revenue) * 10000) / 100 : 0 }, liabilities, reconciliation: { records: reconciliations || [], unreconciledStatements: (reconciliations || []).filter(row => row._id === 'draft').reduce((sum, row) => sum + row.count, 0), difference: (reconciliations || []).reduce((sum, row) => sum + (Number(row.difference) || 0), 0) }, operatingResultBeforeOtherIncomeAndExpenses: salesSummary.grossProfit - operatingExpenses, recordedAccountingFlows: flows, cashMovement, note: 'Net profit is a deterministic management estimate: confirmed receipt gross profit plus approved income entries minus approved operating expenses. It excludes unrecorded adjustments, taxes, depreciation, payroll liabilities and any accounts not represented in these models. Liabilities are movement-based estimates, not confirmed balances, unless complete subledger and opening-balance data exists. Cash-flow components come from approved accounting flows and posted cash/bank journal lines; they are not a substitute for a qualified accountant review.' };
}

async function getSubledgerAging(req) {
    const base = scopeFor(req); const now = new Date();
    const entries = await SubledgerEntry.find(base).select('partyType customer supplierName date dueDate debit credit currency exchangeRate originalAmount baseAmount description reference').sort({ dueDate: 1, date: 1 }).limit(10000).lean();
    const buckets = { customer: { current: 0, days1to30: 0, days31to60: 0, days61to90: 0, over90: 0 }, supplier: { current: 0, days1to30: 0, days31to60: 0, days61to90: 0, over90: 0 } };
    const parties = new Map();
    for (const entry of entries) {
        const balance = (Number(entry.debit) || 0) - (Number(entry.credit) || 0); if (!balance) continue;
        const due = entry.dueDate ? new Date(entry.dueDate) : new Date(entry.date); const age = Math.max(0, Math.floor((now - due) / 86400000)); const bucket = age <= 0 ? 'current' : age <= 30 ? 'days1to30' : age <= 60 ? 'days31to60' : age <= 90 ? 'days61to90' : 'over90'; const partyType = entry.partyType === 'customer' ? 'customer' : 'supplier'; buckets[partyType][bucket] += balance;
        const party = entry.partyType === 'customer' ? String(entry.customer || 'unassigned-customer') : String(entry.supplierName || 'unassigned-supplier'); const row = parties.get(`${entry.partyType}:${party}`) || { partyType: entry.partyType, party, balance: 0, oldestDays: 0, entries: 0 }; row.balance += balance; row.oldestDays = Math.max(row.oldestDays, age); row.entries++; parties.set(`${entry.partyType}:${party}`, row);
    }
    const customer = [...parties.values()].filter(row => row.partyType === 'customer').sort((a, b) => b.balance - a.balance); const supplier = [...parties.values()].filter(row => row.partyType === 'supplier').sort((a, b) => b.balance - a.balance);
    return { type: 'calculation', asOf: now, entries: entries.length, customerReceivables: { total: customer.reduce((sum, row) => sum + row.balance, 0), buckets: buckets.customer, parties: customer }, supplierPayables: { total: supplier.reduce((sum, row) => sum + row.balance, 0), buckets: buckets.supplier, parties: supplier }, note: 'Aging uses posted subledger debit-minus-credit balances and due dates. Opening balances, tax treatment, disputed items and accountant-approved adjustments must still be reviewed.' };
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
    const enriched = items.map(item => { const inboundRow = inboundByCode.get(String(item.itemCode)); const unitsSold = usage.get(String(item._id)) || 0; const dailyDemand = unitsSold / Math.max(1, Number(days) || 30); const daysRemaining = dailyDemand > 0 ? Math.round((item.quantity / dailyDemand) * 100) / 100 : null; return { ...item, unitsSold, averageDailyDemand: Math.round(dailyDemand * 100) / 100, daysRemaining, inboundQuantity: inboundRow?.quantity || 0, inboundRecords: inboundRow?.records || 0, lateInboundRecords: inboundRow?.lateRecords || 0, nextExpectedDelivery: inboundRow?.nextDelivery || null, stockValue: (item.quantity || 0) * (item.unitCost || 0), expiryStatus: !item.expiryDate ? 'not_recorded' : item.expiryDate < end ? 'expired' : item.expiryDate <= expiryCutoff ? 'expiring_soon' : 'valid', status: item.quantity <= 0 ? 'out_of_stock' : item.quantity <= (item.reorderPoint || 0) ? 'low_stock' : usage.has(String(item._id)) ? 'moving' : 'slow_moving' }; });
    return { type: 'calculation', period: { start, end }, lowStock: enriched.filter(i => i.status === 'low_stock'), outOfStock: enriched.filter(i => i.status === 'out_of_stock'), expiringSoon: enriched.filter(i => ['expired', 'expiring_soon'].includes(i.expiryStatus)), inboundAtRisk: enriched.filter(i => i.lateInboundRecords > 0), fastMoving: enriched.filter(i => i.unitsSold >= 10).sort((a,b) => b.unitsSold-a.unitsSold).slice(0,100), slowMoving: enriched.filter(i => i.status === 'slow_moving').slice(0,100), operationalMovements, note: 'Sales movement is calculated from finalized confirmed receipts, operational movement totals come from append-only inventory movements, expiry status uses recorded expiry dates, and inbound risk uses scheduled purchase delivery dates. No stock quantity is changed.' };
}

async function getStockDistributionAnalysis(req, days = 30) {
    const company = req.user.company; const start = new Date(Date.now() - Math.min(Number(days) || 30, 365) * 86400000);
    const [stock, demand] = await Promise.all([
        Inventory.aggregate([{ $match: { company, isActive: true } }, { $group: { _id: { branch: '$branch', itemCode: '$itemCode', itemName: '$name' }, quantity: { $sum: '$quantity' }, reorderPoint: { $max: '$reorderPoint' }, unitCost: { $max: '$unitCost' } } }]),
        Receipt.aggregate([{ $match: { company, status: 'finalized', paymentStatus: 'confirmed', createdAt: { $gte: start } } }, { $unwind: '$items' }, { $group: { _id: { branch: '$branch', itemCode: '$items.itemCode', itemName: '$items.itemName' }, unitsSold: { $sum: '$items.quantity' } } }])
    ]);
    const demandMap = new Map((demand || []).map(row => [`${row._id.branch}:${row._id.itemCode}`, row.unitsSold]));
    const byItem = new Map();
    for (const row of stock || []) { const key = row._id.itemCode; const branchKey = String(row._id.branch); const unitsSold = Number(demandMap.get(`${branchKey}:${key}`) || 0); const item = byItem.get(key) || { itemCode: key, itemName: row._id.itemName, branches: [] }; item.branches.push({ branch: row._id.branch, quantity: row.quantity, unitsSold, reorderPoint: row.reorderPoint, surplus: Math.max(0, row.quantity - Math.max(row.reorderPoint || 0, unitsSold)), shortage: Math.max(0, Math.max(row.reorderPoint || 0, unitsSold) - row.quantity) }); byItem.set(key, item); }
    const recommendations = [];
    for (const item of byItem.values()) { const donors = item.branches.filter(branch => branch.surplus > 0).sort((a, b) => b.surplus - a.surplus); const recipients = item.branches.filter(branch => branch.shortage > 0).sort((a, b) => b.shortage - a.shortage); for (const recipient of recipients) { const donor = donors.find(candidate => candidate.surplus > 0); if (!donor) break; const quantity = Math.min(donor.surplus, recipient.shortage); recommendations.push({ itemCode: item.itemCode, itemName: item.itemName, fromBranch: donor.branch, toBranch: recipient.branch, suggestedQuantity: quantity, reason: 'Demand and recorded stock indicate a possible balancing transfer.' }); donor.surplus -= quantity; recipient.shortage -= quantity; } }
    return { type: 'recommendation', period: { start, end: new Date() }, items: [...byItem.values()], recommendations, note: 'Recommendations use recorded branch stock and confirmed sales only. No transfer, stock adjustment or approval is executed automatically; verify pending purchases, expiry and physical counts first.' };
}

module.exports = { getSnapshot, getCalendarComparison, buildCalendarPeriods, getFindings, getSalesAnalysis, getSalesTargetAnalysis, getFinancialAnalysis, getSubledgerAging, getInventoryAnalysis, getStockDistributionAnalysis, scopeFor, percentChange };
