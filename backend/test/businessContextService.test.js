jest.mock('../models/company', () => ({ findById: jest.fn() }));
jest.mock('../models/Branch', () => ({ find: jest.fn() }));
jest.mock('../models/Warehouse', () => ({ find: jest.fn() }));
jest.mock('../models/Store', () => ({ find: jest.fn() }));
jest.mock('../models/User', () => ({ aggregate: jest.fn(), countDocuments: jest.fn() }));
jest.mock('../models/Inventory', () => ({ aggregate: jest.fn() }));
jest.mock('../models/Receipt', () => ({ aggregate: jest.fn() }));
jest.mock('../models/PreRecord', () => ({ aggregate: jest.fn() }));
jest.mock('../models/AIMemory', () => ({ find: jest.fn() }));

const Company = require('../models/company');
const Branch = require('../models/Branch');
const Warehouse = require('../models/Warehouse');
const Store = require('../models/Store');
const User = require('../models/User');
const Inventory = require('../models/Inventory');
const Receipt = require('../models/Receipt');
const PreRecord = require('../models/PreRecord');
const AIMemory = require('../models/AIMemory');
const { getBusinessContext } = require('../services/ai/businessContextService');

function listQuery(rows) {
    return { select: jest.fn().mockReturnThis(), sort: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue(rows) };
}

describe('businessContextService', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        Company.findById.mockReturnValue({ select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue({ name: 'Example Co', settings: { currency: 'XAF', timezone: 'Africa/Douala' }, password: 'must-not-be-selected' }) }) });
        Branch.find.mockReturnValue(listQuery([{ _id: 'branch-1', name: 'Main', code: 'MAI001', type: 'mixed' }]));
        Warehouse.find.mockReturnValue(listQuery([{ _id: 'warehouse-1', name: 'Central warehouse', code: 'CEN001', branch: 'branch-1' }]));
        Store.find.mockReturnValue(listQuery([{ _id: 'store-1', name: 'Front store', code: 'FRO001', branch: 'branch-1' }]));
        User.aggregate.mockResolvedValue([{ _id: 'stock', employees: 2 }, { _id: null, employees: 1 }]);
        User.countDocuments.mockResolvedValue(2);
        Inventory.aggregate.mockResolvedValueOnce([{ _id: 'food', itemRecords: 12, units: 250, lowStock: 2, outOfStock: 1 }]).mockResolvedValueOnce([{ _id: { branch: 'branch-1', locationType: 'warehouse', warehouse: 'warehouse-1', store: null }, itemRecords: 10, units: 200, lowStock: 1 }]);
        Receipt.aggregate.mockResolvedValue([{ _id: 'branch-1', receipts: 8, revenue: 42000, grossProfit: 9000 }]);
        PreRecord.aggregate.mockResolvedValue([{ _id: 'branch-1', confirmedPurchases: 2, spend: 21000 }]);
        AIMemory.find.mockReturnValue({ select: jest.fn().mockReturnThis(), sort: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue([{ key: 'focus', value: 'Reduce stockouts', category: 'objective', updatedAt: new Date('2026-01-01') }]) });
    });

    test('assembles company structure and module relationships only for the selected branch', async () => {
        const req = { user: { company: 'company-1', role: 'employer' }, branch: 'branch-1' };
        const context = await getBusinessContext(req, { days: 45 });
        expect(context.scope).toEqual({ company: 'company-1', branch: 'branch-1' });
        expect(context.period.days).toBe(45);
        expect(context.structure.branches).toEqual([{ id: 'branch-1', name: 'Main', code: 'MAI001', type: 'mixed', warehouses: 1, stores: 1 }]);
        expect(context.structure.activeEmployees).toBe(2);
        expect(context.stockByLocation[0]).toMatchObject({ branch: 'Main', locationType: 'warehouse', location: 'Central warehouse', units: 200 });
        expect(context.branchPerformance[0]).toEqual({ branch: 'Main', receipts: 8, revenue: 42000, grossProfit: 9000 });
        expect(context.confirmedPurchasesByBranch[0]).toEqual({ branch: 'Main', count: 2, spend: 21000 });
        expect(context.managementContext).toEqual([{ key: 'focus', value: 'Reduce stockouts', category: 'objective', updatedAt: new Date('2026-01-01') }]);
        expect(context).not.toHaveProperty('employeeNames');
        expect(JSON.stringify(context)).not.toContain('must-not-be-selected');
        expect(Warehouse.find).toHaveBeenCalledWith({ company: 'company-1', isActive: true, branch: 'branch-1' });
        expect(Receipt.aggregate.mock.calls[0][0][0].$match).toMatchObject({ company: 'company-1', branch: 'branch-1', status: 'finalized', paymentStatus: 'confirmed' });
    });
});
