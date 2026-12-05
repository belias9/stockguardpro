jest.mock('../models/Inventory', () => ({ find: jest.fn(), countDocuments: jest.fn() }));
jest.mock('../models/Warehouse', () => ({ find: jest.fn() }));

const Inventory = require('../models/Inventory');
const Warehouse = require('../models/Warehouse');
const { listInventory, getLowStock } = require('../services/inventoryService');

function queryChain(rows) {
    const query = {
        populate: jest.fn().mockReturnThis(),
        sort: jest.fn().mockResolvedValue(rows),
        select: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue(rows)
    };
    return query;
}

describe('branch visibility of central warehouse stock', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        Inventory.countDocuments.mockResolvedValue(0);
        Warehouse.find.mockReturnValue(queryChain([{ _id: 'central-warehouse' }]));
        Inventory.find.mockReturnValue(queryChain([]));
    });

    test('branch inventory includes only its own records and explicitly shared central warehouse records', async () => {
        const req = { user: { company: 'company-1', role: 'employee', branch: 'branch-2', activeRoles: ['manager'] }, query: {} };
        await listInventory(req);
        expect(Warehouse.find).toHaveBeenCalledWith({ company: 'company-1', isActive: true, isCentral: true, servedBranches: 'branch-2' });
        expect(Inventory.find).toHaveBeenCalledWith(expect.objectContaining({
            company: 'company-1', isActive: true,
            $and: [{ $or: [{ branch: 'branch-2' }, { warehouse: { $in: ['central-warehouse'] } }] }]
        }));
    });

    test('low-stock review remains branch-scoped while including central stock only when configured', async () => {
        const req = { user: { company: 'company-1', role: 'employee', branch: 'branch-3' } };
        await getLowStock(req);
        expect(Inventory.find).toHaveBeenCalledWith(expect.objectContaining({
            company: 'company-1', isActive: true,
            $or: [{ branch: 'branch-3' }, { warehouse: { $in: ['central-warehouse'] } }]
        }));
    });
});
