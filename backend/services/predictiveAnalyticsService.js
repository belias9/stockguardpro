const Receipt = require('../models/Receipt');
const Inventory = require('../models/Inventory');
const PreRecord = require('../models/PreRecord');
const AccountingEntry = require('../models/AccountingEntry');
const { scopeFor } = require('./businessIntelligenceService');

function round(value) { return Math.round((Number(value) || 0) * 100) / 100; }

function evaluateHoldout(rows, amountField, holdoutDays = 14) {
    const values = rows.map(row => Math.max(0, Number(row[amountField]) || 0));
    if (values.length <= holdoutDays + 2) return { available: false, reason: 'At least 17 active observations are required for a holdout evaluation.' };
    const train = values.slice(0, -holdoutDays); const test = values.slice(-holdoutDays);
    const baseline = train.reduce((sum, value) => sum + value, 0) / train.length;
    const mapeValues = test.filter(value => value > 0).map(value => Math.abs(value - baseline) / value);
    return { available: true, method: 'rolling holdout against historical daily average', holdoutDays, meanAbsolutePercentageError: mapeValues.length ? round(mapeValues.reduce((sum, value) => sum + value, 0) / mapeValues.length * 100) : null, baselineDailyAverage: round(baseline), evaluatedObservations: test.length };
}

function projectDailyRunRate(rows, amountField, days, horizon) {
    const dailyAmounts = rows.map(row => Math.max(0, Number(row[amountField]) || 0));
    const total = dailyAmounts.reduce((sum, amount) => sum + amount, 0);
    const squares = dailyAmounts.reduce((sum, amount) => sum + amount ** 2, 0);
    const mean = total / days;
    const sampleVariance = days > 1 ? Math.max(0, (squares - (total ** 2 / days)) / (days - 1)) : 0;
    const midpoint = (dailyAmounts.length - 1) / 2;
    const denominator = dailyAmounts.reduce((sum, _, index) => sum + (index - midpoint) ** 2, 0);
    const slope = denominator ? dailyAmounts.reduce((sum, amount, index) => sum + (index - midpoint) * (amount - mean), 0) / denominator : 0;
    const trendPerDay = round(slope);
    const projected = mean * horizon;
    const trendAdjustedProjected = Math.max(0, dailyAmounts.reduce((sum, _, index) => sum + Math.max(0, mean + slope * (dailyAmounts.length + index - midpoint)), 0));
    // Approximate 95% range under stationary, independent daily values; this is not a fitted time-series interval.
    const margin = 1.96 * Math.sqrt(sampleVariance * horizon);
    return {
        dailyAverage: round(mean),
        projectedTotal: round(projected),
        trendAdjustedProjectedTotal: round(trendAdjustedProjected),
        approximate95PercentRange: { low: round(Math.max(0, projected - margin)), high: round(projected + margin) },
        activeDays: rows.length,
        trendPerDay,
        trendDirection: Math.abs(trendPerDay) < Math.max(0.01, mean * 0.01) ? 'stable' : trendPerDay > 0 ? 'increasing' : 'decreasing',
        method: 'trend-adjusted daily run rate',
        confidence: days >= 90 && rows.length >= 45 ? 'medium' : 'low',
        confidenceReason: days >= 90 && rows.length >= 45 ? 'At least 90 calendar days and 45 active days are available.' : 'More history and active days are needed for medium confidence.'
    };
}

async function getPredictions(req, { historyDays = 90, forecastDays = 30 } = {}) {
    const days = Math.max(14, Math.min(Number(historyDays) || 90, 365));
    const horizon = Math.max(1, Math.min(Number(forecastDays) || 30, 180));
    const end = new Date(); const start = new Date(end.getTime() - days * 86400000); const base = scopeFor(req);
    const [dailySales, itemUsage, inventory, pendingPurchases, dailyExpenses, dailyPurchases] = await Promise.all([
        Receipt.aggregate([
            { $match: { ...base, status: 'finalized', paymentStatus: 'confirmed', createdAt: { $gte: start, $lt: end } } },
            { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, revenue: { $sum: '$totalAmount' }, receipts: { $sum: 1 } } },
            { $sort: { _id: 1 } }
        ]),
        Receipt.aggregate([
            { $match: { ...base, status: 'finalized', paymentStatus: 'confirmed', createdAt: { $gte: start, $lt: end } } },
            { $unwind: '$items' },
            { $group: { _id: '$items.inventoryItem', units: { $sum: '$items.quantity' }, days: { $addToSet: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } } } } }
        ]),
        Inventory.find({ ...base, isActive: true }).select('name itemCode quantity reorderPoint unitCost unit branch warehouse').limit(5000).lean(),
        PreRecord.aggregate([
            { $match: { ...base, status: { $in: ['pending', 'confirming'] } } },
            { $unwind: '$items' },
            { $group: { _id: { branch: '$branch', warehouse: '$warehouse', itemCode: '$items.itemCode' }, quantity: { $sum: '$items.quantity' }, purchaseRecords: { $addToSet: '$_id' } } },
            { $project: { quantity: 1, purchaseRecordCount: { $size: '$purchaseRecords' } } }
        ]),
        AccountingEntry.aggregate([
            { $match: { ...base, status: 'approved', type: { $in: ['expense', 'operating_expense'] }, date: { $gte: start, $lt: end } } },
            { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$date' } }, amount: { $sum: '$amount' } } },
            { $sort: { _id: 1 } }
        ]),
        PreRecord.aggregate([
            { $match: { ...base, status: 'confirmed', purchaseDate: { $gte: start, $lt: end } } },
            { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$purchaseDate' } }, amount: { $sum: '$totalCost' } } },
            { $sort: { _id: 1 } }
        ])
    ]);
    const totalRevenue = dailySales.reduce((sum, row) => sum + row.revenue, 0);
    const totalReceipts = dailySales.reduce((sum, row) => sum + row.receipts, 0);
    const salesDayCoveragePercent = round(Math.min(100, dailySales.length / days * 100));
    const confidence = days >= 90 && dailySales.length >= 45 ? 'medium' : 'low';
    const avgDailyRevenue = round(totalRevenue / days);
    const avgDailyReceipts = round(totalReceipts / days);
    const revenueProjection = projectDailyRunRate(dailySales, 'revenue', days, horizon);
    const expenseProjection = projectDailyRunRate(dailyExpenses, 'amount', days, horizon);
    const purchaseSpendProjection = projectDailyRunRate(dailyPurchases, 'amount', days, horizon);
    revenueProjection.evaluation = evaluateHoldout(dailySales, 'revenue');
    expenseProjection.evaluation = evaluateHoldout(dailyExpenses, 'amount');
    purchaseSpendProjection.evaluation = evaluateHoldout(dailyPurchases, 'amount');
    const weekdaySeasonality = dailySales.reduce((out, row) => { const day = new Date(`${row._id}T12:00:00Z`).getUTCDay(); const key = String(day); out[key] ||= { total: 0, days: 0 }; out[key].total += Number(row.revenue) || 0; out[key].days += 1; return out; }, {});
    const seasonalityFactors = Object.fromEntries(Object.entries(weekdaySeasonality).map(([day, value]) => [day, round(value.total / value.days / Math.max(0.01, revenueProjection.dailyAverage))]));
    let seasonalityAdjustedTotal = 0;
    for (let offset = 0; offset < horizon; offset++) {
        const futureDay = new Date(end.getTime() + offset * 86400000).getUTCDay();
        const factor = Number(seasonalityFactors[String(futureDay)] || 1);
        const trendAmount = Math.max(0, revenueProjection.dailyAverage + revenueProjection.trendPerDay * (dailySales.length + offset));
        seasonalityAdjustedTotal += trendAmount * factor;
    }
    const byItem = new Map(itemUsage.map(row => [String(row._id), row]));
    const pendingByLocationItem = new Map(pendingPurchases.map(row => [`${String(row._id.branch)}:${String(row._id.warehouse)}:${String(row._id.itemCode)}`, row]));
    const products = inventory.map(item => {
        const usage = byItem.get(String(item._id));
        const pending = pendingByLocationItem.get(`${String(item.branch)}:${String(item.warehouse)}:${String(item.itemCode)}`);
        const avgDailyUnits = round((usage?.units || 0) / days);
        const predictedDemand = round(avgDailyUnits * horizon);
        const daysRemaining = avgDailyUnits > 0 ? round(item.quantity / avgDailyUnits) : null;
        const pendingPurchaseQuantity = Number(pending?.quantity) || 0;
        const recommendedOrder = Math.max(0, Math.ceil(predictedDemand + (item.reorderPoint || 0) - item.quantity - pendingPurchaseQuantity));
        return { itemId: item._id, name: item.name, itemCode: item.itemCode, currentQuantity: item.quantity, pendingPurchaseQuantity, pendingPurchaseRecords: pending?.purchaseRecordCount || 0, unit: item.unit, averageDailyUnits: avgDailyUnits, predictedDemand, daysRemaining, recommendedOrder, urgency: daysRemaining !== null && daysRemaining <= horizon ? (daysRemaining <= 7 ? 'high' : 'medium') : 'low' };
    }).filter(item => item.averageDailyUnits > 0 || item.currentQuantity <= (item.reorderPoint || 0)).sort((a, b) => (b.urgency === 'high') - (a.urgency === 'high') || (a.daysRemaining ?? Infinity) - (b.daysRemaining ?? Infinity));
    return {
        type: 'prediction', generatedAt: new Date(), forecastDays: horizon, historicalDays: days,
        historicalPeriod: { start, end }, confidence,
        assumptions: ['Recorded finalized/non-cancelled receipts represent demand', 'Recent average demand continues through the forecast period', 'Financial projections use approved expense entries and confirmed pre-recorded purchases only', 'Approximate ranges assume stable, independent daily amounts and are not fitted time-series confidence intervals', 'Pending and confirming purchase quantities reduce the suggested new order amount but are not treated as received stock and have no assumed delivery date', 'Unrecorded purchases, transfers and seasonal changes are not assumed'],
        limitations: [
            ...(days < 90 ? ['At least 90 historical calendar days are required for medium confidence.'] : []),
            ...(dailySales.length < 45 ? ['Fewer than 45 distinct sales days are present in the history; forecasts are low confidence.'] : []),
            'Projections use a bounded linear trend over daily aggregates. Weekday seasonality observations and holdout evaluation are reported when enough data exists, but the primary projection remains conservative; with insufficient history we do not model seasonality, closures, changing prices or scheduled business events.',
            'Financial projections are spending/revenue run-rate estimates, not profit, cash-flow, ending-balance or payment forecasts.'
        ],
        sales: { averageDailyRevenue: avgDailyRevenue, averageDailyReceipts: avgDailyReceipts, forecastRevenue: revenueProjection.projectedTotal, approximate95PercentRange: revenueProjection.approximate95PercentRange, confidence: revenueProjection.confidence, dataDaysWithSales: dailySales.length, salesDayCoveragePercent },
        seasonality: { available: dailySales.length >= 28, factors: seasonalityFactors, adjustedForecastRevenue: round(seasonalityAdjustedTotal), method: dailySales.length >= 28 ? 'trend-adjusted run rate multiplied by observed weekday factors' : 'unavailable; neutral factors used', note: dailySales.length >= 28 ? 'Factors are descriptive weekday averages relative to the overall daily average and are not a validated seasonal model.' : 'At least 28 sales observations are needed for a useful weekday pattern.' },
        financial: {
            operatingExpenseRunRate: { ...expenseProjection, source: 'approved operating expense entries' },
            confirmedPurchaseSpendRunRate: { ...purchaseSpendProjection, source: 'confirmed pre-recorded purchases' },
            cashFlowRunRate: { projectedInflow: revenueProjection.trendAdjustedProjectedTotal, projectedOutflow: round(expenseProjection.trendAdjustedProjectedTotal + purchaseSpendProjection.trendAdjustedProjectedTotal), projectedNet: round(revenueProjection.trendAdjustedProjectedTotal - expenseProjection.trendAdjustedProjectedTotal - purchaseSpendProjection.trendAdjustedProjectedTotal), method: 'projected recorded revenue minus approved expenses and confirmed purchase spend', confidence: confidence, limitation: 'This is not a bank cash forecast: credit timing, taxes, payroll, debt, transfers and opening cash balances are not modeled.' }
        },
        products
    };
}

module.exports = { getPredictions, projectDailyRunRate };
