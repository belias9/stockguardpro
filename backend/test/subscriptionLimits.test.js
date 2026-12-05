jest.mock('../models/Subscription', () => ({ find: jest.fn(), findOne: jest.fn() }));
jest.mock('../models/company', () => ({ updateOne: jest.fn() }));
jest.mock('../models/Branch', () => ({ countDocuments: jest.fn() }));
jest.mock('../models/User', () => ({ countDocuments: jest.fn() }));
jest.mock('../models/Warehouse', () => ({ countDocuments: jest.fn() }));

const Subscription = require('../models/Subscription');
const Branch = require('../models/Branch');
const User = require('../models/User');
const Warehouse = require('../models/Warehouse');
const { assertPlanLimit } = require('../services/subscriptionFeatureService');

describe('subscription resource limits', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        Subscription.findOne.mockReturnValue({ populate: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue({ status: 'active', plan: { name: 'Starter', limits: { branches: 1, employees: 2, warehouses: 1 } } }) }) });
    });

    test('blocks creation beyond the branch limit', async () => {
        Branch.countDocuments.mockResolvedValue(1);
        await expect(assertPlanLimit('company-1', 'branches')).rejects.toMatchObject({ code: 'PLAN_LIMIT_REACHED', status: 403 });
    });

    test('counts only active employees for employee limits', async () => {
        User.countDocuments.mockResolvedValue(1);
        await expect(assertPlanLimit('company-1', 'employees')).resolves.toBeDefined();
        expect(User.countDocuments).toHaveBeenCalledWith({ company: 'company-1', isActive: true, role: 'employee' });
    });

    test('enforces warehouse limits', async () => {
        Warehouse.countDocuments.mockResolvedValue(1);
        await expect(assertPlanLimit('company-1', 'warehouses')).rejects.toMatchObject({ code: 'PLAN_LIMIT_REACHED' });
    });
});
