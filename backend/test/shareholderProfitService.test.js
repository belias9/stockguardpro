const Receipt = require('../models/Receipt');
const { getMonthlyShareholderProfit } = require('../services/shareholderProfitService');

describe('monthly shareholder profit estimates', () => {
    afterEach(() => jest.restoreAllMocks());

    test('uses only finalized confirmed receipts and applies ownership percentages to gross profit', async () => {
        jest.spyOn(Receipt, 'aggregate').mockResolvedValue([
            { _id: '2026-10', receipts: 4, revenue: 50000, grossProfit: 10000 },
            { _id: '2026-11', receipts: 2, revenue: 25000, grossProfit: 5000 }
        ]);
        const company = {
            _id: 'company-1', settings: { timezone: 'UTC', currency: 'XAF' },
            governance: { shareholders: [{ name: 'Owner A', email: 'a@example.test', ownershipPercent: 25 }] }
        };
        const now = new Date('2026-11-30T12:00:00.000Z');

        const result = await getMonthlyShareholderProfit(company, now, 12);

        expect(Receipt.aggregate).toHaveBeenCalledWith(expect.arrayContaining([
            { $match: expect.objectContaining({ company: 'company-1', status: 'finalized', paymentStatus: 'confirmed' }) }
        ]));
        const pipeline = Receipt.aggregate.mock.calls[0][0];
        const group = pipeline.find(stage => stage.$group)?.$group;
        expect(group.revenue.$sum).toHaveProperty('$max');
        expect(group.grossProfit.$sum).toHaveProperty('$subtract');
        expect(result.months).toHaveLength(12);
        expect(result.months.at(-2)).toMatchObject({ month: '2026-10', revenue: 50000, grossProfit: 10000 });
        expect(result.shareholders[0].monthly.at(-2)).toEqual({ month: '2026-10', estimatedGrossProfitShare: 2500 });
        expect(result.shareholders[0].monthly.at(-1)).toEqual({ month: '2026-11', estimatedGrossProfitShare: 1250 });
        expect(result.basis).toMatch(/not net profit/);
    });
});
