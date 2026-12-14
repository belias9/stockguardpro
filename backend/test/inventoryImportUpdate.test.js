jest.mock('../models/Subscription', () => ({ findOne: jest.fn() }));

const Inventory = require('../models/Inventory');
const Warehouse = require('../models/Warehouse');
const auditHelper = require('../utils/auditHelper');
const { importItems } = require('../services/inventoryService');
const Subscription = require('../models/Subscription');

describe('inventory CSV import matching', () => {
    afterEach(() => jest.restoreAllMocks());

    test('updates an existing item at the selected location and applies the employer quantity reconciliation as a movement', async () => {
        const item = {
            _id: 'item-1', company: 'company-1', branch: 'branch-1', warehouse: 'warehouse-1', store: null,
            itemCode: 'RICE001', name: 'Rice', description: '', category: 'food', unit: 'kg', unitCost: 4,
            quantity: 20, quantityPerCarton: null, cartonPrice: null, sellingPrice: 5, minStockLevel: 10, reorderPoint: 20,
            images: [], save: jest.fn().mockResolvedValue(),
            recordMovement: jest.fn(function ({ quantity }) { this.quantity += quantity; }),
            toPublicJSON: jest.fn(() => ({ _id: 'item-1', name: item.name }))
        };
        jest.spyOn(Warehouse, 'findOne').mockReturnValue({ select: () => ({ lean: async () => ({ _id: 'warehouse-1', branch: 'branch-1' }) }) });
        jest.spyOn(Inventory, 'findOne').mockResolvedValue(item);
        jest.spyOn(auditHelper, 'log').mockResolvedValue();
        const req = { user: { _id: 'employer-1', company: 'company-1', role: 'employer', firstName: 'A', lastName: 'B' } };
        Subscription.findOne.mockReturnValue({ populate: () => ({ lean: async () => ({ status: 'active', plan: { name: 'Test', limits: { inventoryImportRows: 100 } } }) }) });

        const result = await importItems(req, { items: [{ itemCode: 'rice001', name: 'Premium rice', unitCost: 4.5, quantity: 35, warehouseId: 'warehouse-1' }] });

        expect(result.createdCount).toBe(0);
        expect(result.updatedCount).toBe(1);
        expect(item.name).toBe('Premium rice');
        expect(item.unitCost).toBe(4.5);
        expect(item.quantity).toBe(35);
        expect(item.recordMovement).toHaveBeenCalledWith(expect.objectContaining({ quantity: 15, reason: 'Inventory CSV import quantity reconciliation' }));
        expect(result.errors).toHaveLength(0);
    });
});
