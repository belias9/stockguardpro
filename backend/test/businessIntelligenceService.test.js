const { percentChange, getFindings, scopeFor, buildCalendarPeriods } = require('../services/businessIntelligenceService');
const aiService = require('../services/aiService');
const aiAnalysisQueue = require('../services/aiAnalysisQueueService');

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
