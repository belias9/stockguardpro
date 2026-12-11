const Receipt = require('../models/Receipt');
const { buildCalendarPeriods } = require('./businessIntelligenceService');
const NET_RECEIPT_SALES = { $max: [0, { $subtract: [{ $subtract: [{ $ifNull: ['$subtotal', '$totalAmount'] }, { $ifNull: ['$totalDiscount', 0] }] }, { $ifNull: ['$totalTax', 0] }] }] };

async function getMonthlyShareholderProfit(company, now = new Date(), requestedMonths = 12) {
    const months = Math.min(36, Math.max(1, Number.parseInt(requestedMonths, 10) || 12));
    const settings = company.settings || {};
    const timezone = settings.timezone || 'UTC';
    const anchor = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (months - 1), 15, 12));
    const start = buildCalendarPeriods('month', anchor, timezone).current.start;
    const rows = await Receipt.aggregate([
        { $match: { company: company._id, status: 'finalized', paymentStatus: 'confirmed', createdAt: { $gte: start, $lt: now } } },
        { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$createdAt', timezone } }, receipts: { $sum: 1 }, revenue: { $sum: NET_RECEIPT_SALES }, grossProfit: { $sum: { $subtract: [NET_RECEIPT_SALES, { $ifNull: ['$totalCost', 0] }] } } } },
        { $sort: { _id: 1 } }
    ]);
    const byMonth = new Map(rows.map(row => [row._id, row]));
    const monthly = [];
    for (let i = 0; i < months; i += 1) {
        const date = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + i, 15, 12));
        const key = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
        const row = byMonth.get(key) || { receipts: 0, revenue: 0, grossProfit: 0 };
        monthly.push({ month: key, receipts: row.receipts, revenue: row.revenue, grossProfit: row.grossProfit });
    }
    const shareholders = (company.governance?.shareholders || []).map(owner => ({
        name: owner.name,
        email: owner.email,
        ownershipPercent: Number(owner.ownershipPercent || 0),
        monthly: monthly.map(row => ({ month: row.month, estimatedGrossProfitShare: Math.round(row.grossProfit * Number(owner.ownershipPercent || 0)) / 100 }))
    }));
    return {
        currency: settings.currency || 'XAF', timezone, months: monthly, shareholders,
        basis: 'Estimated ownership share of recorded gross profit from finalized, payment-confirmed receipts. This is not net profit, a declared dividend, or a payment due.'
    };
}

module.exports = { getMonthlyShareholderProfit };
