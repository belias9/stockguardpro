jest.mock('../models/Inventory', () => ({ find: jest.fn() }));
jest.mock('../models/Receipt', () => ({ aggregate: jest.fn() }));

const Inventory = require('../models/Inventory');
const Receipt = require('../models/Receipt');
const { getStructureValueReport } = require('../services/dashboardService');

describe('dashboard sales tax basis', () => {
    test('keeps collected amount separate and calculates profit from revenue excluding tax', async () => {
        const query = { populate: jest.fn() };
        query.populate.mockReturnValueOnce(query).mockResolvedValueOnce([]);
        Inventory.find.mockReturnValue(query);
        Receipt.aggregate.mockResolvedValue([{ _id: null, totalSold: 119, revenueExcludingTax: 100, totalCost: 50, transactionCount: 1 }]);
        const result = await getStructureValueReport({ user: { company: 'company-1', role: 'employer' } }, {});
        expect(result.sales).toMatchObject({ totalSold: 119, revenueExcludingTax: 100, totalCost: 50, profit: 50, profitMargin: 50, transactionCount: 1 });
        expect(result.sales.profitBasis).toMatch(/excluding recorded tax/);
        const group = Receipt.aggregate.mock.calls[0][0].find(stage => stage.$group)?.$group;
        expect(group.revenueExcludingTax.$sum).toHaveProperty('$max');
        expect(Receipt.aggregate.mock.calls[0][0][0].$match).toMatchObject({ status: 'finalized', paymentStatus: 'confirmed' });
    });
});
