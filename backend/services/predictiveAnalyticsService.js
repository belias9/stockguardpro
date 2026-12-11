const Receipt = require('../models/Receipt');
const Inventory = require('../models/Inventory');
const PreRecord = require('../models/PreRecord');
const AccountingEntry = require('../models/AccountingEntry');
const { scopeFor } = require('./businessIntelligenceService');

const NET_RECEIPT_SALES = { $max: [0, { $subtract: [{ $subtract: [{ $ifNull: ['$subtotal', '$totalAmount'] }, { $ifNull: ['$totalDiscount', 0] }] }, { $ifNull: ['$totalTax', 0] }] }] };

function round(value) { return Math.round((Number(value) || 0) * 100) / 100; }

function calendarize(rows, amountField, start, end, countFields = []) {
    const byDay = new Map(rows.map(row => [String(row._id), row]));
    const cursor = new Date(start); cursor.setUTCHours(0, 0, 0, 0);
    const last = new Date(end); last.setUTCHours(0, 0, 0, 0);
    const daily = [];
    while (cursor <= last) {
        const key = cursor.toISOString().slice(0, 10);
        const row = byDay.get(key) || {};
        daily.push({ _id: key, [amountField]: Number(row[amountField]) || 0, ...Object.fromEntries(countFields.map(field => [field, Number(row[field]) || 0])) });
        cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return daily;
}

function evaluateHoldout(rows, amountField, holdoutDays = 14) {
    const values = rows.map(row => Math.max(0, Number(row[amountField]) || 0));
    if (values.length <= holdoutDays + 2) return { available: false, reason: 'At least 17 calendar-day observations are required for a holdout evaluation.' };
    const train = values.slice(0, -holdoutDays); const test = values.slice(-holdoutDays);
    const baseline = train.reduce((sum, value) => sum + value, 0) / train.length;
    const midpoint = (train.length - 1) / 2;
    const denominator = train.reduce((sum, _, index) => sum + (index - midpoint) ** 2, 0);
    const slope = denominator ? train.reduce((sum, value, index) => sum + (index - midpoint) * (value - baseline), 0) / denominator : 0;
    const trendPredictions = test.map((_, index) => Math.max(0, baseline + slope * (train.length + index - midpoint)));
    const trendErrors = test.map((actual, index) => Math.abs(actual - trendPredictions[index]));
    const baselineErrors = test.map(actual => Math.abs(actual - baseline));
    const mapeValues = test.map((actual, index) => actual > 0 ? trendErrors[index] / actual : null).filter(value => value !== null);
    const smapeValues = test.map((actual, index) => 2 * trendErrors[index] / Math.max(1, Math.abs(actual) + Math.abs(trendPredictions[index])));
    const mae = errors => errors.reduce((sum, value) => sum + value, 0) / errors.length;
    const weekdayRows = rows.slice(0, -holdoutDays).filter(row => /^\d{4}-\d{2}-\d{2}$/.test(String(row._id || '')));
    const seasonalGroups = new Map();
    for (const row of weekdayRows) { const weekday = new Date(`${row._id}T12:00:00Z`).getUTCDay(); const group = seasonalGroups.get(weekday) || { total: 0, days: 0 }; group.total += Math.max(0, Number(row[amountField]) || 0); group.days++; seasonalGroups.set(weekday, group); }
    const weekdayAvailable = weekdayRows.length >= 56 && weekdayRows.filter(row => Number(row[amountField]) > 0).length >= 28 && seasonalGroups.size === 7;
    const seasonalErrors = weekdayAvailable ? test.map((actual, index) => { const row = rows[rows.length - holdoutDays + index]; const weekday = new Date(`${row._id}T12:00:00Z`).getUTCDay(); const group = seasonalGroups.get(weekday); return Math.abs(actual - group.total / group.days); }) : null;
    const seasonalMae = seasonalErrors ? mae(seasonalErrors) : null;
    return { available: true, method: 'chronological holdout of bounded linear trend versus historical-average baseline', holdoutDays, meanAbsoluteError: round(mae(trendErrors)), meanAbsolutePercentageError: mapeValues.length ? round(mapeValues.reduce((sum, value) => sum + value, 0) / mapeValues.length * 100) : null, symmetricMeanAbsolutePercentageError: round(smapeValues.reduce((sum, value) => sum + value, 0) / smapeValues.length * 100), baselineMeanAbsoluteError: round(mae(baselineErrors)), improvesOnAverageBaseline: mae(trendErrors) < mae(baselineErrors), weekdaySeasonalEvaluation: { available: weekdayAvailable, method: weekdayAvailable ? 'weekday-of-week mean fitted on training window and evaluated on chronological holdout' : 'unavailable; requires at least 56 training calendar days, 28 nonzero observations and all weekdays', meanAbsoluteError: seasonalMae === null ? null : round(seasonalMae), improvesOnAverageBaseline: seasonalMae === null ? null : seasonalMae < mae(baselineErrors), improvesOnTrend: seasonalMae === null ? null : seasonalMae < mae(trendErrors), trainingDays: weekdayRows.length }, rollingOriginEvaluation: evaluateRollingOrigins(rows, amountField, holdoutDays), baselineDailyAverage: round(baseline), evaluatedObservations: test.length, nonZeroActualObservations: mapeValues.length };
}

function evaluateRollingOrigins(rows, amountField, holdoutDays = 14, maxFolds = 3) {
    const values = rows.map(row => Math.max(0, Number(row[amountField]) || 0));
    const minTrainingDays = 28;
    const foldCount = Math.min(maxFolds, Math.floor((values.length - minTrainingDays) / holdoutDays));
    if (foldCount < 2) return { available: false, reason: `At least ${minTrainingDays + holdoutDays * 2} calendar days are required for two rolling-origin evaluations.` };
    const trendErrors = []; const baselineErrors = []; const seasonalErrors = []; let seasonalFolds = 0; let minimumTraining = Infinity;
    const firstTestIndex = values.length - foldCount * holdoutDays;
    for (let fold = 0; fold < foldCount; fold++) {
        const testStart = firstTestIndex + fold * holdoutDays; const train = values.slice(0, testStart); const actual = values.slice(testStart, testStart + holdoutDays); minimumTraining = Math.min(minimumTraining, train.length);
        const baseline = train.reduce((sum, value) => sum + value, 0) / train.length; const midpoint = (train.length - 1) / 2;
        const denominator = train.reduce((sum, _, index) => sum + (index - midpoint) ** 2, 0);
        const slope = denominator ? train.reduce((sum, value, index) => sum + (index - midpoint) * (value - baseline), 0) / denominator : 0;
        actual.forEach((value, offset) => {
            const predicted = Math.max(0, baseline + slope * (train.length + offset - midpoint)); trendErrors.push(Math.abs(value - predicted)); baselineErrors.push(Math.abs(value - baseline));
        });
        if (train.length >= 56 && train.filter(value => value > 0).length >= 28 && rows[testStart]?.['_id']) {
            const groups = new Map();
            for (let index = 0; index < train.length; index++) {
                const rowId = String(rows[index]?._id || ''); if (!/^\d{4}-\d{2}-\d{2}$/.test(rowId)) continue;
                const weekday = new Date(`${rowId}T12:00:00Z`).getUTCDay(); const group = groups.get(weekday) || { total: 0, count: 0 }; group.total += train[index]; group.count++; groups.set(weekday, group);
            }
            if (groups.size === 7 && actual.every((_, offset) => /^\d{4}-\d{2}-\d{2}$/.test(String(rows[testStart + offset]?._id || '')))) {
                actual.forEach((value, offset) => { const weekday = new Date(`${rows[testStart + offset]._id}T12:00:00Z`).getUTCDay(); const group = groups.get(weekday); seasonalErrors.push(Math.abs(value - group.total / group.count)); }); seasonalFolds++;
            }
        }
    }
    const mae = errors => errors.length ? errors.reduce((sum, value) => sum + value, 0) / errors.length : null;
    const trendMae = mae(trendErrors); const baselineMae = mae(baselineErrors); const seasonMae = mae(seasonalErrors);
    return { available: true, method: 'expanding-window rolling-origin evaluation; each fold fits on earlier calendar days only', folds: foldCount, holdoutDaysPerFold: holdoutDays, evaluatedObservations: trendErrors.length, minimumTrainingDays: minimumTraining, trendMeanAbsoluteError: round(trendMae), baselineMeanAbsoluteError: round(baselineMae), trendImprovesOnBaseline: trendMae < baselineMae, weekdaySeasonal: { available: seasonalFolds >= 2, folds: seasonalFolds, evaluatedObservations: seasonalErrors.length, meanAbsoluteError: seasonMae === null ? null : round(seasonMae), improvesOnBaseline: seasonMae === null ? null : seasonMae < baselineMae, improvesOnTrend: seasonMae === null ? null : seasonMae < trendMae } };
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
            { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, revenue: { $sum: NET_RECEIPT_SALES }, receipts: { $sum: 1 } } },
            { $sort: { _id: 1 } }
        ]),
        Receipt.aggregate([
            { $match: { ...base, status: 'finalized', paymentStatus: 'confirmed', createdAt: { $gte: start, $lt: end } } },
            { $unwind: '$items' },
            { $group: { _id: '$items.inventoryItem', units: { $sum: '$items.quantity' }, days: { $addToSet: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } } } } }
        ]),
        Inventory.find({ ...base, isActive: true }).select('name itemCode quantity reorderPoint unitCost unit branch warehouse expiryDate leadTimeDays').limit(5000).lean(),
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
    const observedSalesDays = dailySales.length;
    const observedExpenseDays = dailyExpenses.length;
    const observedPurchaseDays = dailyPurchases.length;
    const dailySalesSeries = calendarize(dailySales, 'revenue', start, end, ['receipts']);
    const dailyExpenseSeries = calendarize(dailyExpenses, 'amount', start, end);
    const dailyPurchaseSeries = calendarize(dailyPurchases, 'amount', start, end);
    const totalRevenue = dailySales.reduce((sum, row) => sum + row.revenue, 0);
    const totalReceipts = dailySales.reduce((sum, row) => sum + row.receipts, 0);
    const salesDayCoveragePercent = round(Math.min(100, observedSalesDays / days * 100));
    let confidence = 'low';
    const avgDailyRevenue = round(totalRevenue / days);
    const avgDailyReceipts = round(totalReceipts / days);
    const revenueProjection = projectDailyRunRate(dailySalesSeries, 'revenue', days, horizon);
    const expenseProjection = projectDailyRunRate(dailyExpenseSeries, 'amount', days, horizon);
    const purchaseSpendProjection = projectDailyRunRate(dailyPurchaseSeries, 'amount', days, horizon);
    revenueProjection.activeDays = observedSalesDays;
    expenseProjection.activeDays = observedExpenseDays;
    purchaseSpendProjection.activeDays = observedPurchaseDays;
    revenueProjection.evaluation = evaluateHoldout(dailySalesSeries, 'revenue');
    expenseProjection.evaluation = evaluateHoldout(dailyExpenseSeries, 'amount');
    purchaseSpendProjection.evaluation = evaluateHoldout(dailyPurchaseSeries, 'amount');
    const rollingSalesEvaluation = revenueProjection.evaluation.rollingOriginEvaluation;
    confidence = days >= 90 && observedSalesDays >= 45 && rollingSalesEvaluation?.available && rollingSalesEvaluation.trendImprovesOnBaseline ? 'medium' : 'low';
    revenueProjection.confidence = confidence;
    revenueProjection.confidenceReason = confidence === 'medium' ? 'At least 90 calendar days and 45 active sales days are available, and the trend method improved on the average baseline in rolling-origin evaluation.' : 'Low confidence: available history or active days are limited, rolling-origin evaluation is unavailable, or trend did not improve on the average baseline.';
    const weekdaySeasonality = dailySalesSeries.reduce((out, row) => { const day = new Date(`${row._id}T12:00:00Z`).getUTCDay(); const key = String(day); out[key] ||= { total: 0, days: 0 }; out[key].total += Number(row.revenue) || 0; out[key].days += 1; return out; }, {});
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
        const expiryDate = item.expiryDate ? new Date(item.expiryDate) : null;
        const daysToExpiry = expiryDate && Number.isFinite(expiryDate.getTime()) ? Math.ceil((expiryDate.getTime() - end.getTime()) / 86400000) : null;
        const expiredQuantity = daysToExpiry !== null && daysToExpiry < 0 ? Math.max(0, Number(item.quantity) || 0) : 0;
        const sellableQuantity = Math.max(0, (Number(item.quantity) || 0) - expiredQuantity);
        const daysRemaining = avgDailyUnits > 0 ? round(sellableQuantity / avgDailyUnits) : null;
        const leadTimeDays = Math.max(0, Number(item.leadTimeDays) || 0);
        const leadTimeDemand = round(avgDailyUnits * leadTimeDays);
        const pendingPurchaseQuantity = Number(pending?.quantity) || 0;
        const recommendedOrder = Math.max(0, Math.ceil(predictedDemand + (item.reorderPoint || 0) - sellableQuantity - pendingPurchaseQuantity));
        const expiryReviewRequired = daysToExpiry !== null && daysToExpiry <= horizon && Number(item.quantity) > 0;
        const stockoutBeforeLeadTime = daysRemaining !== null && leadTimeDays > 0 && daysRemaining <= leadTimeDays;
        return { itemId: item._id, name: item.name, itemCode: item.itemCode, currentQuantity: item.quantity, sellableQuantity, expiredQuantity, pendingPurchaseQuantity, pendingPurchaseRecords: pending?.purchaseRecordCount || 0, unit: item.unit, averageDailyUnits: avgDailyUnits, predictedDemand, daysRemaining, leadTimeDays, leadTimeDemand, stockoutBeforeLeadTime, expiryDate, daysToExpiry, expiryStatus: daysToExpiry === null ? 'not_recorded' : daysToExpiry < 0 ? 'expired' : daysToExpiry <= horizon ? 'expiring_soon' : 'valid', expiryReviewRequired, recommendedOrder, urgency: expiredQuantity > 0 || stockoutBeforeLeadTime || (daysRemaining !== null && daysRemaining <= Math.min(horizon, 7)) ? 'high' : (daysRemaining !== null && daysRemaining <= horizon || expiryReviewRequired) ? 'medium' : 'low' };
    }).filter(item => item.averageDailyUnits > 0 || item.currentQuantity <= (item.reorderPoint || 0) || item.expiryReviewRequired).sort((a, b) => (b.urgency === 'high') - (a.urgency === 'high') || (a.daysRemaining ?? Infinity) - (b.daysRemaining ?? Infinity));
    return {
        type: 'prediction', generatedAt: new Date(), forecastDays: horizon, historicalDays: days,
        historicalPeriod: { start, end }, confidence,
        assumptions: ['Recorded finalized/non-cancelled receipts represent demand', 'Recent average demand continues through the forecast period', 'Inventory lead-time risk is based on configured item leadTimeDays and recent average demand', 'Expiry alerts use the item-level expiry date and do not represent batch-level quantity allocation', 'Financial projections use approved expense entries and confirmed pre-recorded purchases only', 'Approximate ranges assume stable, independent daily amounts and are not fitted time-series confidence intervals', 'Pending and confirming purchase quantities reduce the suggested new order amount but are not treated as received stock and have no assumed delivery date', 'Unrecorded purchases, transfers and seasonal changes are not assumed'],
        limitations: [
            ...(days < 90 ? ['At least 90 historical calendar days are required for medium confidence.'] : []),
            ...(dailySales.length < 45 ? ['Fewer than 45 distinct sales days are present in the history; forecasts are low confidence.'] : []),
            ...(!rollingSalesEvaluation?.available ? ['Rolling-origin evaluation needs more calendar history for at least two independent holdout windows.'] : []),
            ...(rollingSalesEvaluation?.available && !rollingSalesEvaluation.trendImprovesOnBaseline ? ['The trend model did not improve on the historical-average baseline across rolling-origin windows; confidence remains low.'] : []),
            'Projections use calendarized daily observations, including zero-activity days, with a bounded linear trend. With insufficient history we do not model seasonality; descriptive weekday factors and holdout evaluation are reported only when coverage is adequate. Closures, changing prices and scheduled business events are not modeled.',
            'Financial projections are spending/revenue run-rate estimates, not profit, cash-flow, ending-balance or payment forecasts.'
        ],
        sales: { averageDailyRevenue: avgDailyRevenue, averageDailyReceipts: avgDailyReceipts, forecastRevenue: revenueProjection.projectedTotal, approximate95PercentRange: revenueProjection.approximate95PercentRange, confidence: revenueProjection.confidence, dataDaysWithSales: observedSalesDays, salesDayCoveragePercent, trendHoldoutEvaluation: revenueProjection.evaluation, rollingOriginEvaluation: rollingSalesEvaluation },
        seasonality: { available: days >= 56 && observedSalesDays >= 28, factors: seasonalityFactors, adjustedForecastRevenue: round(seasonalityAdjustedTotal), method: days >= 56 && observedSalesDays >= 28 ? 'trend-adjusted run rate multiplied by descriptive observed weekday factors' : 'unavailable; neutral factors used', holdoutEvaluation: revenueProjection.evaluation.weekdaySeasonalEvaluation, rollingOriginEvaluation: rollingSalesEvaluation?.weekdaySeasonal, selectedForPrimaryForecast: false, note: days >= 56 && observedSalesDays >= 28 ? 'Factors are descriptive weekday averages. Weekday performance is checked with chronological and rolling-origin holdouts and is not selected as the primary forecast; more seasonal cycles and production evaluation are required.' : 'At least 56 calendar days and 28 active sales days are needed for descriptive weekday factors.' },
        financial: {
            operatingExpenseRunRate: { ...expenseProjection, source: 'approved operating expense entries' },
            confirmedPurchaseSpendRunRate: { ...purchaseSpendProjection, source: 'confirmed pre-recorded purchases' },
            cashFlowRunRate: { projectedInflow: revenueProjection.trendAdjustedProjectedTotal, projectedOutflow: round(expenseProjection.trendAdjustedProjectedTotal + purchaseSpendProjection.trendAdjustedProjectedTotal), projectedNet: round(revenueProjection.trendAdjustedProjectedTotal - expenseProjection.trendAdjustedProjectedTotal - purchaseSpendProjection.trendAdjustedProjectedTotal), method: 'projected recorded revenue minus approved expenses and confirmed purchase spend', confidence: confidence, limitation: 'This is not a bank cash forecast: credit timing, taxes, payroll, debt, transfers and opening cash balances are not modeled.' }
        },
        products
    };
}

module.exports = { getPredictions, projectDailyRunRate, calendarize, evaluateHoldout, evaluateRollingOrigins };
