jest.mock('../models/Receipt', () => ({ aggregate: jest.fn() }));
jest.mock('../models/Inventory', () => ({ find: jest.fn() }));
jest.mock('../models/PreRecord', () => ({ aggregate: jest.fn() }));
jest.mock('../models/AccountingEntry', () => ({ aggregate: jest.fn() }));

const Receipt = require('../models/Receipt');
const Inventory = require('../models/Inventory');
const PreRecord = require('../models/PreRecord');
const AccountingEntry = require('../models/AccountingEntry');
const { getPredictions, projectDailyRunRate, calendarize, evaluateHoldout, evaluateRollingOrigins } = require('../services/predictiveAnalyticsService');

describe('inventory replenishment prediction', () => {
    beforeEach(() => jest.clearAllMocks());

    test('deducts pending purchase quantities from suggested replenishment by branch and warehouse', async () => {
        const item = { _id: 'item-1', name: 'Rice', itemCode: 'RICE001', quantity: 2, reorderPoint: 2, unit: 'piece', branch: 'branch-1', warehouse: 'warehouse-1' };
        Receipt.aggregate.mockResolvedValueOnce([{ _id: '2026-11-20', revenue: 5000, receipts: 2 }]).mockResolvedValueOnce([{ _id: 'item-1', units: 30, days: [] }]);
        Inventory.find.mockReturnValue({ select: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue([item]) });
        PreRecord.aggregate.mockResolvedValue([
            { _id: { branch: 'branch-1', warehouse: 'warehouse-1', itemCode: 'RICE001' }, quantity: 10, purchaseRecordCount: 2 },
            { _id: { branch: 'branch-2', warehouse: 'warehouse-2', itemCode: 'RICE001' }, quantity: 100, purchaseRecordCount: 1 }
        ]);
        AccountingEntry.aggregate.mockResolvedValue([{ _id: '2026-11-20', amount: 1200 }]);

        const result = await getPredictions({ user: { company: 'company-1', role: 'employer' }, branch: null }, { historyDays: 30, forecastDays: 30 });
        expect(result.products[0]).toMatchObject({ pendingPurchaseQuantity: 10, pendingPurchaseRecords: 2, recommendedOrder: 20 });
        expect(PreRecord.aggregate).toHaveBeenCalledWith(expect.arrayContaining([
            expect.objectContaining({ $match: expect.objectContaining({ company: 'company-1', status: { $in: ['pending', 'confirming'] } }) })
        ]));
        expect(result.assumptions.join(' ')).toMatch(/not treated as received stock/);
        expect(result.confidence).toBe('low');
        expect(result.sales.salesDayCoveragePercent).toBeLessThan(100);
        expect(result.limitations.join(' ')).toMatch(/do not model seasonality/);
        expect(result.financial.operatingExpenseRunRate).toMatchObject({ dailyAverage: 40, projectedTotal: 1200, activeDays: 1, confidence: 'low' });
        expect(result.financial.operatingExpenseRunRate.source).toBe('approved operating expense entries');
        expect(result.limitations.join(' ')).toMatch(/not profit, cash-flow/);
        expect(AccountingEntry.aggregate).toHaveBeenCalledWith(expect.arrayContaining([
            expect.objectContaining({ $match: expect.objectContaining({ company: 'company-1', status: 'approved', type: { $in: ['expense', 'operating_expense'] } }) })
        ]));
    });

    test('returns an uncertainty range and keeps projections non-negative', () => {
        const steady = projectDailyRunRate([{ amount: 100 }, { amount: 100 }], 'amount', 2, 10);
        expect(steady).toMatchObject({ dailyAverage: 100, projectedTotal: 1000, approximate95PercentRange: { low: 1000, high: 1000 } });
        const volatile = projectDailyRunRate([{ amount: 0 }, { amount: 1000 }], 'amount', 2, 1);
        expect(volatile.approximate95PercentRange.low).toBe(0);
        expect(volatile.approximate95PercentRange.high).toBeGreaterThan(volatile.projectedTotal);
    });

    test('calendarizes zero-activity days before fitting time trends', () => {
        const series = calendarize([
            { _id: '2026-01-01', revenue: 100, receipts: 1 },
            { _id: '2026-01-03', revenue: 300, receipts: 2 }
        ], 'revenue', new Date('2026-01-01T00:00:00.000Z'), new Date('2026-01-03T00:00:00.000Z'), ['receipts']);
        expect(series).toEqual([
            { _id: '2026-01-01', revenue: 100, receipts: 1 },
            { _id: '2026-01-02', revenue: 0, receipts: 0 },
            { _id: '2026-01-03', revenue: 300, receipts: 2 }
        ]);
    });

    test('holdout evaluates the trend method against a historical-average baseline', () => {
        const evaluation = evaluateHoldout(Array.from({ length: 30 }, (_, index) => ({ amount: 100 + index * 2 })), 'amount', 7);
        expect(evaluation).toMatchObject({ available: true, method: expect.stringContaining('linear trend'), holdoutDays: 7, improvesOnAverageBaseline: true, evaluatedObservations: 7 });
        expect(evaluation.meanAbsoluteError).toBeLessThan(evaluation.baselineMeanAbsoluteError);
    });

    test('evaluates weekday effects on a chronological holdout without fitting the holdout', () => {
        const start = new Date('2026-01-01T00:00:00.000Z');
        const rows = Array.from({ length: 100 }, (_, index) => {
            const day = new Date(start.getTime() + index * 86400000);
            const weekday = day.getUTCDay();
            return { _id: day.toISOString().slice(0, 10), amount: 100 + weekday * 20 };
        });
        const evaluation = evaluateHoldout(rows, 'amount', 14);
        expect(evaluation.weekdaySeasonalEvaluation).toMatchObject({ available: true, method: expect.stringContaining('training window'), meanAbsoluteError: 0, improvesOnAverageBaseline: true, improvesOnTrend: true, trainingDays: 86 });
    });

    test('uses expanding-window rolling-origin tests to evaluate weekday seasonality across multiple periods', () => {
        const start = new Date('2026-01-01T00:00:00.000Z');
        const rows = Array.from({ length: 120 }, (_, index) => {
            const day = new Date(start.getTime() + index * 86400000);
            const weekday = day.getUTCDay();
            return { _id: day.toISOString().slice(0, 10), amount: 100 + weekday * 20 };
        });
        const result = evaluateRollingOrigins(rows, 'amount', 14, 3);
        expect(result).toMatchObject({ available: true, folds: 3, holdoutDaysPerFold: 14, evaluatedObservations: 42, weekdaySeasonal: { available: true, folds: 3, evaluatedObservations: 42, meanAbsoluteError: 0, improvesOnBaseline: true } });
        expect(evaluateRollingOrigins(rows.slice(0, 55), 'amount', 14, 3)).toMatchObject({ available: false });
    });
});
