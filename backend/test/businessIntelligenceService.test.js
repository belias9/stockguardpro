jest.mock('../models/Inventory', () => ({ aggregate: jest.fn(), find: jest.fn() }));
jest.mock('../models/Receipt', () => ({ aggregate: jest.fn() }));
jest.mock('../models/PreRecord', () => ({ aggregate: jest.fn() }));

const { percentChange, getFindings, scopeFor, buildCalendarPeriods } = require('../services/businessIntelligenceService');
const aiService = require('../services/aiService');
const aiAnalysisQueue = require('../services/aiAnalysisQueueService');
const Inventory = require('../models/Inventory');
const Receipt = require('../models/Receipt');
const PreRecord = require('../models/PreRecord');
const { getStockDistributionAnalysis, getInventoryAnalysis } = require('../services/businessIntelligenceService');

describe('business intelligence safety calculations', () => {
    test('compares equivalent periods without inventing a baseline', () => {
        expect(percentChange(120, 100)).toBe(20);
        expect(percentChange(0, 0)).toBe(0);
        expect(percentChange(120, 0)).toBeNull();
    });

    test('compares matching elapsed calendar periods in the company timezone', () => {
        const now = new Date('2026-03-01T01:30:00.000Z');
        const day = buildCalendarPeriods('day', now, 'America/Los_Angeles');
        expect(day.current.start.toISOString()).toBe('2026-02-28T08:00:00.000Z');
        expect(day.current.end.toISOString()).toBe('2026-03-01T01:30:00.000Z');
        expect(day.previous.start.toISOString()).toBe('2026-02-27T08:00:00.000Z');
        expect(day.previous.end.toISOString()).toBe('2026-02-28T01:30:00.000Z');

        const week = buildCalendarPeriods('week', new Date('2026-02-18T12:00:00.000Z'), 'UTC');
        expect(week.current.start.toISOString()).toBe('2026-02-16T00:00:00.000Z');
        expect(week.current.end.toISOString()).toBe('2026-02-18T12:00:00.000Z');
        expect(week.previous.start.toISOString()).toBe('2026-02-09T00:00:00.000Z');
        expect(week.previous.end.toISOString()).toBe('2026-02-11T12:00:00.000Z');

        const month = buildCalendarPeriods('month', new Date('2026-03-15T12:00:00.000Z'), 'UTC');
        expect(month.current.start.toISOString()).toBe('2026-03-01T00:00:00.000Z');
        expect(month.current.end.toISOString()).toBe('2026-03-15T12:00:00.000Z');
        expect(month.previous.start.toISOString()).toBe('2026-02-01T00:00:00.000Z');
        expect(month.previous.end.toISOString()).toBe('2026-02-15T12:00:00.000Z');
    });

    test('rejects unsupported calendar comparison periods', () => {
        expect(() => buildCalendarPeriods('quarter')).toThrow('Period must be day, week, month, or year');
    });

    test('scope is always tenant-bound and employees cannot widen branch scope', () => {
        expect(scopeFor({ user: { role: 'employer', company: 'company-a' }, branch: 'branch-a' })).toEqual({ company: 'company-a', branch: 'branch-a' });
        expect(scopeFor({ user: { role: 'employee', company: 'company-a', branch: 'branch-a' }, branch: 'branch-b' })).toEqual({ company: 'company-a', branch: 'branch-a' });
        expect(scopeFor({ user: { role: 'employer', company: 'company-a' }, branch: null })).toEqual({ company: 'company-a' });
    });

    test('classifies stock and profitability findings as reviewable signals', async () => {
        const findings = await getFindings({}, {
            current: { revenue: 100, grossProfit: -20, inventory: { outOfStock: 2, lowStock: 4 } },
            comparison: { revenuePercent: -25 }
        });
        expect(findings.map(f => f.kind)).toEqual(expect.arrayContaining(['anomaly', 'fact']));
        expect(findings.every(f => f.summary && f.evidence)).toBe(true);
        expect(findings.some(f => f.title.includes('fraud'))).toBe(false);
    });

    test('configured anomaly threshold changes revenue findings', async () => {
        const snapshot = { current: { revenue: 100, grossProfit: 20, inventory: { outOfStock: 0, lowStock: 0 } }, comparison: { revenuePercent: -25 } };
        expect((await getFindings({}, snapshot, { anomalyPercent: 30 })).some(f => f.title === 'Revenue declined materially')).toBe(false);
        expect((await getFindings({}, snapshot, { anomalyPercent: 20 })).some(f => f.title === 'Revenue declined materially')).toBe(true);
    });

    test('connects rising purchase spend with flat revenue without claiming causation', async () => {
        const findings = await getFindings({}, {
            current: { revenue: 1000, grossProfit: 250, inventory: { outOfStock: 0, lowStock: 0 } },
            comparison: { purchaseSpendPercent: 40, revenuePercent: -2 }
        }, { anomalyPercent: 20 });
        const finding = findings.find(row => row.title === 'Purchase spend rose while revenue did not');
        expect(finding).toMatchObject({ kind: 'anomaly', priority: 'medium' });
        expect(finding.summary).toMatch(/does not establish a cause/);
        expect(finding.evidence).toHaveLength(2);
    });

    test('recorded operating result decline includes source-period evidence and states its limits', async () => {
        const findings = await getFindings({}, {
            current: { revenue: 1000, grossProfit: 300, expenses: 250, approvedOtherIncome: 0, recordedNetResult: 50, inventory: { outOfStock: 0, lowStock: 0 } },
            comparison: { revenuePercent: 5, grossProfitPercent: 10, recordedNetResultPercent: -40 }
        });
        const finding = findings.find(row => row.title === 'Recorded operating result declined materially');
        expect(finding).toMatchObject({ kind: 'anomaly', priority: 'high' });
        expect(finding.evidence).toEqual(expect.arrayContaining([expect.objectContaining({ label: 'Current recorded result', value: 50 })]));
        expect(finding.summary).toContain('incomplete postings');
    });

    test('explains when gross profit falls behind revenue growth', async () => {
        const findings = await getFindings({}, {
            current: { revenue: 1200, grossProfit: 180, grossMarginPercent: 15, inventory: { outOfStock: 0, lowStock: 0 } },
            comparison: { revenuePercent: 20, grossProfitPercent: -5, grossMarginPoints: -3.95 }
        });
        const finding = findings.find(row => row.title === 'Gross profit is not keeping pace with revenue');
        expect(finding).toMatchObject({ kind: 'anomaly', priority: 'high' });
        expect(finding.summary).toMatch(/does not establish a cause/);
        expect(finding.evidence.map(item => item.label)).toContain('Gross-margin point change');
    });

    test('stock distribution respects lead-time buffers and limits near-expiry transfers to recipient demand', async () => {
        const soonExpiry = new Date(Date.now() + 10 * 86400000);
        const expired = new Date(Date.now() - 86400000);
        Inventory.aggregate.mockResolvedValueOnce([
            { _id: { branch: 'donor', itemCode: 'MILK', itemName: 'Milk' }, quantity: 50, reorderPoint: 5, safetyStock: 2, leadTimeDays: 5, expiryDates: [soonExpiry] },
            { _id: { branch: 'receiver', itemCode: 'MILK', itemName: 'Milk' }, quantity: 1, reorderPoint: 5, safetyStock: 2, leadTimeDays: 7, expiryDates: [null] },
            { _id: { branch: 'expired-donor', itemCode: 'MILK', itemName: 'Milk' }, quantity: 100, reorderPoint: 0, safetyStock: 0, leadTimeDays: 0, expiryDates: [expired] }
        ]);
        Receipt.aggregate.mockResolvedValueOnce([
            { _id: { branch: 'donor', itemCode: 'MILK' }, unitsSold: 20 },
            { _id: { branch: 'receiver', itemCode: 'MILK' }, unitsSold: 100 },
            { _id: { branch: 'expired-donor', itemCode: 'MILK' }, unitsSold: 0 }
        ]);
        const result = await getStockDistributionAnalysis({ user: { company: 'company-1' } }, 30);
        expect(result.recommendations).toHaveLength(1);
        expect(result.recommendations[0]).toMatchObject({ fromBranch: 'donor', toBranch: 'receiver', suggestedQuantity: 22, expiryStatus: 'expiring_soon' });
        expect(result.recommendations[0].reason).toMatch(/before the item-level expiry/);
        expect(result.items[0].branches.find(row => row.branch === 'expired-donor')).toMatchObject({ expiredQuantity: 100, sellableQuantity: 0, surplus: 0 });
        expect(Inventory.aggregate.mock.calls[0][0][0].$match).toMatchObject({ company: 'company-1', isActive: true });
    });

    test('expired branch stock does not cover another branch demand or qualify for transfer', async () => {
        Inventory.aggregate.mockResolvedValueOnce([
            { _id: { branch: 'donor', itemCode: 'RICE', itemName: 'Rice' }, quantity: 20, reorderPoint: 0, safetyStock: 0, leadTimeDays: 0, expiryLots: [{ date: null, quantity: 20 }] },
            { _id: { branch: 'receiver', itemCode: 'RICE', itemName: 'Rice' }, quantity: 15, reorderPoint: 10, safetyStock: 0, leadTimeDays: 0, expiryLots: [{ date: new Date(Date.now() - 86400000), quantity: 15 }] }
        ]);
        Receipt.aggregate.mockResolvedValueOnce([]);
        const result = await getStockDistributionAnalysis({ user: { company: 'company-1' } }, 30);
        const receiver = result.items[0].branches.find(row => row.branch === 'receiver');
        expect(receiver).toMatchObject({ quantity: 15, expiredQuantity: 15, sellableQuantity: 0, shortage: 10 });
        expect(receiver.remainingShortage).toBe(0);
        expect(result.recommendations).toMatchObject([expect.objectContaining({ fromBranch: 'donor', toBranch: 'receiver', suggestedQuantity: 10 })]);
    });

    test('expired item records are excluded from sellable stock and days of cover', async () => {
        const item = { _id: 'expired-1', itemCode: 'MILK', name: 'Milk', quantity: 50, reorderPoint: 5, unitCost: 2, expiryDate: new Date(Date.now() - 86400000) };
        Inventory.find.mockReturnValue({ select: jest.fn().mockReturnThis(), sort: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue([item]) });
        Receipt.aggregate.mockResolvedValueOnce([{ _id: 'expired-1', units: 30 }]);
        Inventory.aggregate.mockResolvedValueOnce([]);
        PreRecord.aggregate.mockResolvedValueOnce([]);
        const result = await getInventoryAnalysis({ user: { company: 'company-1', role: 'employer' }, branch: null }, 30);
        expect(result.outOfStock).toEqual([expect.objectContaining({ itemCode: 'MILK', quantity: 50, expiredQuantity: 50, sellableQuantity: 0, daysRemaining: 0, expiryStatus: 'expired' })]);
        expect(result.note).toMatch(/batch quantities cannot be separated/);
    });

    test('provider failure never prevents a deterministic explanation fallback', async () => {
        const original = process.env.OPENAI_API_KEY;
        delete process.env.OPENAI_API_KEY;
        const result = await aiService.explainBusinessQuestion({}, 'Explain sales', { revenue: 100 });
        expect(result.available).toBe(false);
        expect(result.explanation).toBeNull();
        if (original !== undefined) process.env.OPENAI_API_KEY = original;
    });

    test('offline/provider-unavailable queue processing exits safely without database work', async () => {
        const original = process.env.OPENAI_API_KEY;
        delete process.env.OPENAI_API_KEY;
        await expect(aiAnalysisQueue.processPending()).resolves.toEqual({ processed: 0, skipped: true, reason: 'provider_not_configured' });
        if (original !== undefined) process.env.OPENAI_API_KEY = original;
    });
});
