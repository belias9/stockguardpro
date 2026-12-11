const businessIntelligence = require('../businessIntelligenceService');
const domainIntelligence = require('../aiDomainIntelligenceService');
const predictiveAnalytics = require('../predictiveAnalyticsService');
const businessContext = require('./businessContextService');
const { listEngines } = require('./engineRegistry');

function boundedDays(value) {
    const days = Number.parseInt(value, 10);
    return Number.isFinite(days) ? Math.max(1, Math.min(days, 365)) : 30;
}

function total(rows, key) {
    return rows.reduce((sum, row) => sum + (Number(row[key]) || 0), 0);
}

function recommendationFromFinding(finding) {
    if (finding.kind === 'anomaly') {
        return { source: finding.title, priority: finding.priority, action: 'Review the listed evidence and underlying business records with an authorised manager.' };
    }
    if (finding.title === 'Low-stock items require attention') {
        return { source: finding.title, priority: finding.priority, action: 'Review reorder quantities and pending purchases or transfers before replenishing.' };
    }
    return { source: finding.title, priority: finding.priority, action: finding.summary };
}

async function runEngine(name, operation, failures) {
    try {
        return await operation();
    } catch (error) {
        failures.push({ engine: name, message: 'This analysis could not be loaded for the current request.' });
        return null;
    }
}

async function getAssessment(req, config = {}, options = {}) {
    const days = boundedDays(options.days);
    const parsedEnd = options.end ? new Date(options.end) : new Date();
    const end = Number.isNaN(parsedEnd.getTime()) ? new Date() : parsedEnd;
    const parsedStart = options.start ? new Date(options.start) : new Date(end.getTime() - days * 86400000);
    const start = Number.isNaN(parsedStart.getTime()) ? new Date(end.getTime() - days * 86400000) : parsedStart;
    if (start >= end) throw new Error('Assessment start date must be earlier than its end date');
    if (end - start > 366 * 86400000) start.setTime(end.getTime() - 366 * 86400000);
    const failures = [];
    const allowed = new Set(Array.isArray(config.allowedServices) ? config.allowedServices : require('./planServiceCatalog').AI_SERVICE_KEYS);
    const enabled = (service, operation) => allowed.has(service) ? operation : async () => null;
    const results = await Promise.all([
        runEngine('business_intelligence', enabled('business_overview', () => businessIntelligence.getSnapshot(req, { start, end })), failures),
        runEngine('sales_intelligence', enabled('sales_intelligence', () => businessIntelligence.getSalesAnalysis(req, days)), failures),
        runEngine('financial_intelligence', enabled('financial_intelligence', () => businessIntelligence.getFinancialAnalysis(req, days)), failures),
        runEngine('inventory_intelligence', enabled('inventory_intelligence', () => businessIntelligence.getInventoryAnalysis(req, days)), failures),
        runEngine('workforce_intelligence', enabled('workforce_intelligence', () => domainIntelligence.workforce(req, days)), failures),
        runEngine('customer_intelligence', enabled('customer_intelligence', () => domainIntelligence.customers(req, days)), failures),
        runEngine('supplier_intelligence', enabled('purchasing_supplier_intelligence', () => domainIntelligence.suppliers(req, Math.min(days * 2, 730))), failures),
        runEngine('predictive_analytics', enabled('predictive_analytics', () => predictiveAnalytics.getPredictions(req, { historyDays: Math.max(days, 14), forecastDays: 30 })), failures),
        runEngine('business_context_memory', enabled('business_context_memory', () => businessContext.getBusinessContext(req, { days })), failures)
    ]);

    const [snapshot, sales, financial, inventory, workforce, customers, suppliers, predictions, context] = results;
    let findings = snapshot ? await runEngine('anomaly_detection', () => businessIntelligence.getFindings(req, snapshot, config.thresholds), failures) || [] : [];
    findings = findings.filter(item => {
        const title = String(item.title || '').toLowerCase();
        if (/recorded operating result/.test(title)) return allowed.has('sales_intelligence') && allowed.has('financial_intelligence');
        if (/stock|inventory/.test(title)) return allowed.has('inventory_intelligence');
        if (/expense|purchase/.test(title)) return allowed.has('financial_intelligence') || allowed.has('purchasing_supplier_intelligence');
        if (/revenue|profit|sales|discount|receipt/.test(title)) return allowed.has('sales_intelligence');
        return allowed.has('business_overview');
    });
    const licensedSnapshot = snapshot ? { ...snapshot, current: { ...snapshot.current }, previous: snapshot.previous ? { ...snapshot.previous } : null, comparison: snapshot.comparison ? { ...snapshot.comparison } : null } : null;
    for (const periodData of [licensedSnapshot?.current, licensedSnapshot?.previous].filter(Boolean)) {
        if (!allowed.has('sales_intelligence')) for (const key of ['receipts', 'revenue', 'costOfSales', 'grossProfit', 'discounts', 'grossMarginPercent', 'discountRatePercent', 'recordedNetResult', 'recordedNetMarginPercent']) delete periodData[key];
        if (!allowed.has('financial_intelligence')) for (const key of ['expenses', 'approvedOtherIncome', 'recordedNetResult', 'recordedNetMarginPercent']) delete periodData[key];
        if (!allowed.has('financial_intelligence') && !allowed.has('purchasing_supplier_intelligence')) delete periodData.purchaseSpend;
        if (!allowed.has('inventory_intelligence')) delete periodData.inventory;
    }
    if (licensedSnapshot?.comparison) {
        if (!allowed.has('sales_intelligence')) for (const key of ['revenuePercent', 'grossProfitPercent', 'receiptsPercent', 'grossMarginPercent', 'grossMarginPoints', 'discountsPercent', 'discountRatePoints', 'costOfSalesPercent', 'recordedNetResultPercent', 'recordedNetMarginPoints']) delete licensedSnapshot.comparison[key];
        if (!allowed.has('financial_intelligence')) { delete licensedSnapshot.comparison.expensePercent; delete licensedSnapshot.comparison.recordedNetResultPercent; delete licensedSnapshot.comparison.recordedNetMarginPoints; }
        if (!allowed.has('financial_intelligence') && !allowed.has('purchasing_supplier_intelligence')) delete licensedSnapshot.comparison.purchaseSpendPercent;
    }
    const current = licensedSnapshot?.current || null;
    const recommendations = findings.map(recommendationFromFinding);
    if (inventory?.outOfStock?.length) {
        recommendations.push({ source: 'Out-of-stock inventory', priority: 'high', action: 'Check approved purchase and transfer records, then decide whether replenishment is needed.' });
    }
    const forecastItems = predictions?.products?.filter(item => item.urgency === 'high').slice(0, 10) || [];
    if (forecastItems.length) {
        recommendations.push({ source: 'Inventory demand forecast', priority: 'high', action: 'Review forecasted stock coverage and proposed quantities; forecasts do not account for unrecorded supply or seasonal changes.' });
    }

    const period = { start, end };
    const scope = snapshot?.scope || { company: req.user.company, branch: req.user.role === 'employer' ? (req.branch || null) : (req.user.branch || null) };
    const engines = listEngines();
    return {
        generatedAt: new Date(),
        scope,
        period,
        classifications: {
            verifiedFacts: current ? {
                ...(current.receipts !== undefined ? { confirmedReceipts: current.receipts } : {}),
                ...(current.inventory ? { inventoryItems: current.inventory.items, lowStockItems: current.inventory.lowStock, outOfStockItems: current.inventory.outOfStock } : {})
            } : null,
            calculatedStatistics: current ? {
                ...(current.revenue !== undefined ? { revenue: current.revenue, grossProfit: current.grossProfit } : {}),
                ...(current.expenses !== undefined ? { approvedOperatingExpenses: current.expenses } : {}),
                ...(current.purchaseSpend !== undefined ? { confirmedPurchaseSpend: current.purchaseSpend } : {}),
                salesVsPreviousEquivalentPeriodPercent: licensedSnapshot.comparison?.revenuePercent ?? null
            } : null,
            predictions: predictions ? {
                forecastPeriodDays: predictions.forecastDays,
                confidence: predictions.confidence,
                estimatedRevenue: predictions.sales.forecastRevenue,
                highUrgencyProducts: forecastItems.map(item => ({ name: item.name, itemCode: item.itemCode, daysRemaining: item.daysRemaining, recommendedOrder: item.recommendedOrder }))
            } : null,
            recommendations,
            unverifiedAnomalies: findings.filter(item => item.kind === 'anomaly').map(item => ({ title: item.title, priority: item.priority, summary: item.summary, evidence: item.evidence }))
        },
        domains: {
            sales: sales ? { productCount: sales.byProduct.length, cashierCount: sales.byCashier.length, topProducts: sales.byProduct.slice(0, 5), note: sales.note } : null,
            finance: financial ? { approvedExpenseCategories: financial.expenses.length, approvedExpenses: total(financial.expenses, 'total'), confirmedPurchaseGroups: financial.purchases.length, confirmedPurchases: total(financial.purchases, 'total'), note: 'Net profit and cash flow are not inferred where the available accounting records do not support them.' } : null,
            inventory: inventory ? { lowStock: inventory.lowStock.slice(0, 10), outOfStock: inventory.outOfStock.slice(0, 10), fastMoving: inventory.fastMoving.slice(0, 5), slowMovingCount: inventory.slowMoving.length, note: inventory.note } : null,
            workforce: workforce ? { employees: workforce.employees, attendanceRecords: workforce.attendanceRecords, repeatedLateness: workforce.repeatedLateness, missingRecords: workforce.missingRecords, note: workforce.note } : null,
            customers: customers ? { totalCustomers: customers.totalCustomers, activeCustomers: customers.activeCustomers, inactiveCustomers: customers.inactiveCustomers } : null,
            suppliers: suppliers ? { supplierCount: suppliers.suppliers.length, pendingPurchases: suppliers.suppliers.reduce((sum, supplier) => sum + supplier.pending, 0), note: suppliers.note } : null
        },
        businessContext: allowed.has('business_context_memory') ? context : null,
        architecture: {
            engines,
            implementedCount: engines.filter(engine => engine.state === 'implemented').length,
            partialCount: engines.filter(engine => engine.state === 'partial').length,
            externalCount: engines.filter(engine => engine.state === 'external').length
        },
        limitations: [
            'All results are limited to records available for the authenticated company and selected branch.',
            'Anomaly signals indicate records for review; they do not prove a cause or misconduct.',
            ...(predictions?.limitations || []),
            ...(failures.length ? ['One or more intelligence engines did not return results for this request.'] : [])
        ],
        unavailableEngines: failures
    };
}

module.exports = { getAssessment };
