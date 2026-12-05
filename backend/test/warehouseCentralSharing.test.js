jest.mock('../models/Branch', () => ({ find: jest.fn() }));

const Branch = require('../models/Branch');
const Warehouse = require('../models/Warehouse');
const { warehouseServesBranch, validateServedBranches } = require('../services/warehouseService');

describe('shared central warehouse boundaries', () => {
    beforeEach(() => jest.clearAllMocks());

    test('a central warehouse serves only its primary and explicitly selected branches', () => {
        const warehouse = { branch: 'branch-1', isCentral: true, servedBranches: ['branch-2', 'branch-3'] };
        expect(warehouseServesBranch(warehouse, 'branch-1')).toBe(true);
        expect(warehouseServesBranch(warehouse, 'branch-2')).toBe(true);
        expect(warehouseServesBranch(warehouse, 'branch-4')).toBe(false);
        expect(warehouseServesBranch({ branch: 'branch-1', isCentral: false, servedBranches: ['branch-2'] }, 'branch-2')).toBe(false);
    });

    test('central warehouse sharing requires at least one additional branch', async () => {
        await expect(validateServedBranches('company-1', 'branch-1', true, [])).rejects.toMatchObject({ status: 400 });
        await expect(validateServedBranches('company-1', 'branch-1', false, ['branch-2'])).resolves.toEqual([]);
    });

    test('served branch selection is deduplicated and validated inside the company', async () => {
        Branch.find.mockReturnValue({ select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue([{ _id: 'branch-2' }]) }) });
        await expect(validateServedBranches('company-1', 'branch-1', true, ['branch-1', 'branch-2', 'branch-2'])).resolves.toEqual(['branch-2']);
        expect(Branch.find).toHaveBeenCalledWith({ _id: { $in: ['branch-2'] }, company: 'company-1', isActive: true });
        await expect(validateServedBranches('company-1', 'branch-1', true, ['branch-2', 'branch-foreign'])).rejects.toMatchObject({ status: 400 });
    });

    test('schema stores central designation and explicit branch sharing separately from primary ownership', () => {
        expect(Warehouse.schema.path('isCentral').defaultValue).toBe(false);
        expect(Warehouse.schema.path('servedBranches').caster.options.ref).toBe('Branch');
        expect(Warehouse.schema.path('branch').isRequired).toBe(true);
    });
});
