jest.mock('../services/businessIntelligenceService', () => ({
    getSnapshot: jest.fn(),
    getFindings: jest.fn(),
    getSalesAnalysis: jest.fn(),
    getFinancialAnalysis: jest.fn(),
    getInventoryAnalysis: jest.fn()
}));
jest.mock('../services/aiDomainIntelligenceService', () => ({ workforce: jest.fn(), customers: jest.fn(), suppliers: jest.fn() }));
jest.mock('../services/predictiveAnalyticsService', () => ({ getPredictions: jest.fn() }));
jest.mock('../services/ai/businessContextService', () => ({ getBusinessContext: jest.fn() }));

const businessIntelligence = require('../services/businessIntelligenceService');
const domainIntelligence = require('../services/aiDomainIntelligenceService');
const predictiveAnalytics = require('../services/predictiveAnalyticsService');
const businessContext = require('../services/ai/businessContextService');
const { getAssessment } = require('../services/ai/generalManagerCore');

describe('generalManagerCore', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        businessIntelligence.getSnapshot.mockResolvedValue({
            scope: { company: 'company-1', branch: 'branch-1' },
            current: { start: new Date('2026-01-01'), end: new Date('2026-01-31'), receipts: 8, revenue: 42000, grossProfit: 9000, grossMarginPercent: 21, discountRatePercent: 2, discounts: 800, expenses: 4000, purchaseSpend: 21000, inventory: { items: 20, lowStock: 3, outOfStock: 1 } },
            comparison: { revenuePercent: -25, grossProfitPercent: -10, grossMarginPercent: -5, grossMarginPoints: -2.5, discountsPercent: 5, discountRatePoints: 1.2, costOfSalesPercent: 8 }
        });
        businessIntelligence.getFindings.mockResolvedValue([{ kind: 'anomaly', priority: 'high', title: 'Revenue declined', summary: 'Review records.', evidence: [{ label: 'Change', value: -25, source: 'Receipts' }] }, { kind: 'fact', priority: 'medium', title: 'Low-stock items require attention', summary: 'Review replenishment.' }]);
        businessIntelligence.getSalesAnalysis.mockResolvedValue({ byProduct: [{ name: 'Item A' }], byCashier: [{ name: 'Cashier A' }], note: 'Confirmed sales only.' });
        businessIntelligence.getFinancialAnalysis.mockResolvedValue({ expenses: [{ total: 4000 }], purchases: [{ total: 21000 }] });
        businessIntelligence.getInventoryAnalysis.mockResolvedValue({ lowStock: [{ name: 'Item B' }], outOfStock: [{ name: 'Item C' }], fastMoving: [], slowMoving: [], note: 'No mutation.' });
        domainIntelligence.workforce.mockResolvedValue({ employees: 4, attendanceRecords: 80, repeatedLateness: 1, missingRecords: 2 });
        domainIntelligence.customers.mockResolvedValue({ totalCustomers: 9, activeCustomers: 5, inactiveCustomers: 4 });
        domainIntelligence.suppliers.mockResolvedValue({ suppliers: [{ pending: 1 }] });
        predictiveAnalytics.getPredictions.mockResolvedValue({ forecastDays: 30, confidence: 'low', sales: { forecastRevenue: 50000 }, limitations: ['Limited history.'], products: [{ name: 'Item B', itemCode: 'ITE001', urgency: 'high', daysRemaining: 4, recommendedOrder: 12 }] });
        businessContext.getBusinessContext.mockResolvedValue({ structure: { branches: [{ name: 'Main' }] } });
    });

    test('unifies scoped results while keeping facts, calculations, predictions and unverified signals distinct', async () => {
        const req = { user: { company: 'company-1', role: 'employer' }, branch: 'branch-1' };
        const result = await getAssessment(req, { thresholds: { anomalyPercent: 20 } }, { days: 45 });
        expect(result.scope).toEqual({ company: 'company-1', branch: 'branch-1' });
        expect(Math.round((result.period.end - result.period.start) / 86400000)).toBe(45);
        expect(result.classifications.verifiedFacts).toMatchObject({ confirmedReceipts: 8, lowStockItems: 3, outOfStockItems: 1 });
        expect(result.classifications.calculatedStatistics).toMatchObject({ revenue: 42000, grossProfit: 9000, approvedOperatingExpenses: 4000 });
        expect(result.classifications.predictions).toMatchObject({ forecastPeriodDays: 30, confidence: 'low', estimatedRevenue: 50000 });
        expect(result.classifications.unverifiedAnomalies).toHaveLength(1);
        expect(result.classifications.recommendations.length).toBeGreaterThanOrEqual(3);
        expect(result.businessContext.structure.branches[0].name).toBe('Main');
        expect(result.architecture.implementedCount + result.architecture.partialCount + result.architecture.externalCount).toBe(result.architecture.engines.length);
        expect(predictiveAnalytics.getPredictions).toHaveBeenCalledWith(req, { historyDays: 45, forecastDays: 30 });
    });

    test('bounds the requested history period', async () => {
        await getAssessment({ user: { company: 'company-1', role: 'employer' }, branch: null }, {}, { days: 999999 });
        const snapshotOptions = businessIntelligence.getSnapshot.mock.calls[0][1];
        expect(Math.round((snapshotOptions.end - snapshotOptions.start) / 86400000)).toBe(365);
    });

    test('does not return unlicensed domain figures in the consolidated assessment', async () => {
        const result = await getAssessment({ user: { company: 'company-1', role: 'employer' }, branch: null }, { allowedServices: ['business_overview'] }, { days: 30 });
        expect(result.classifications.calculatedStatistics).not.toHaveProperty('revenue');
        expect(result.classifications.calculatedStatistics).not.toHaveProperty('approvedOperatingExpenses');
        expect(result.classifications.verifiedFacts).not.toHaveProperty('inventoryItems');
        expect(result.domains.sales).toBeNull();
        expect(result.domains.finance).toBeNull();
        expect(result.domains.inventory).toBeNull();
        expect(result.classifications.calculatedStatistics).not.toHaveProperty('confirmedPurchaseSpend');
        expect(result.classifications.calculatedStatistics).not.toHaveProperty('grossMarginPercent');
        expect(result.classifications.calculatedStatistics).not.toHaveProperty('discountRatePoints');
        expect(result.businessContext).toBeNull();
        expect(businessIntelligence.getSalesAnalysis).not.toHaveBeenCalled();
        expect(businessContext.getBusinessContext).not.toHaveBeenCalled();
    });
});
