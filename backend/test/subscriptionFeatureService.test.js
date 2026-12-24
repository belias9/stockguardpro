jest.mock('../models/Subscription', () => ({ find: jest.fn() }));
jest.mock('../models/company', () => ({ updateOne: jest.fn() }));

const Subscription = require('../models/Subscription');
const Company = require('../models/company');
const { PLAN_FEATURE_KEYS, syncPlanFeaturesToCompanies } = require('../services/subscriptionFeatureService');

describe('subscription plan feature propagation', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        Subscription.find.mockReturnValue({ select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue([{ company: 'company-1' }, { company: 'company-2' }]) }) });
        Company.updateOne.mockResolvedValue({ acknowledged: true });
    });

    test('mirrors the Master AI entitlement explicitly to subscribed companies', async () => {
        const state = await syncPlanFeaturesToCompanies('plan-1', ['inventory', 'ai_general_manager']);
        expect(PLAN_FEATURE_KEYS).toContain('ai_general_manager');
        expect(state).toMatchObject({ ai: false, ai_general_manager: true });
        expect(Company.updateOne).toHaveBeenCalledTimes(2);
        expect(Company.updateOne).toHaveBeenCalledWith({ _id: 'company-1' }, { $set: { features: state } });
    });

    test('disables mirrored features when the plan feature is removed', async () => {
        const state = await syncPlanFeaturesToCompanies('plan-1', ['inventory']);
        expect(state.ai_general_manager).toBe(false);
        expect(Company.updateOne).toHaveBeenCalledWith({ _id: 'company-2' }, { $set: { features: state } });
    });

    test('propagates selected AI services with the plan entitlement', async () => {
        await syncPlanFeaturesToCompanies('plan-1', ['ai_general_manager'], ['sales_intelligence', 'business_chat']);
        expect(Company.updateOne).toHaveBeenCalledWith({ _id: 'company-1' }, { $set: { features: expect.objectContaining({ ai_general_manager: true }), aiServices: ['sales_intelligence', 'business_chat'] } });
    });

    test('mirrors the local server installation entitlement', async () => {
        const state = await syncPlanFeaturesToCompanies('plan-1', ['local_server']);
        expect(PLAN_FEATURE_KEYS).toContain('local_server');
        expect(state.local_server).toBe(true);
    });
});
