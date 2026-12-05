const Inventory = require('../models/Inventory');
const auditHelper = require('../utils/auditHelper');
const { setSellingPrice } = require('../services/inventoryService');

describe('selling price changes', () => {
    afterEach(() => jest.restoreAllMocks());

    test('a branch manager saves a selling price only for inventory in their branch', async () => {
        const item = { _id: 'item-1', company: 'company-1', branch: 'branch-1', name: 'Rice', sellingPrice: 10, save: jest.fn(), toPublicJSON: jest.fn(() => ({ sellingPrice: 25 })) };
        jest.spyOn(Inventory, 'findOne').mockResolvedValue(item);
        jest.spyOn(auditHelper, 'log').mockResolvedValue();
        const req = { user: { _id: 'manager-1', company: 'company-1', branch: 'branch-1', role: 'employee', activeRoles: ['manager'] } };

        const result = await setSellingPrice(req, 'item-1', '25');

        expect(Inventory.findOne).toHaveBeenCalledWith({ _id: 'item-1', company: 'company-1' });
        expect(item.sellingPrice).toBe(25);
        expect(item.save).toHaveBeenCalled();
        expect(result.sellingPrice).toBe(25);
    });

    test('a manager cannot set prices for another branch', async () => {
        const item = { _id: 'item-1', branch: 'branch-2', sellingPrice: 10, save: jest.fn() };
        jest.spyOn(Inventory, 'findOne').mockResolvedValue(item);
        const req = { user: { company: 'company-1', branch: 'branch-1', role: 'employee', activeRoles: ['manager'] } };

        await expect(setSellingPrice(req, 'item-1', 25)).rejects.toMatchObject({ status: 403 });
        expect(item.save).not.toHaveBeenCalled();
    });

    test('selling price rejects negative and nonnumeric values', async () => {
        jest.spyOn(Inventory, 'findOne');
        const req = { user: { role: 'employer' } };
        await expect(setSellingPrice(req, 'item-1', -1)).rejects.toMatchObject({ status: 400 });
        await expect(setSellingPrice(req, 'item-1', 'not-a-price')).rejects.toMatchObject({ status: 400 });
        expect(Inventory.findOne).not.toHaveBeenCalled();
    });
});
