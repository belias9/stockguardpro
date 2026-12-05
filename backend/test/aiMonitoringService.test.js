jest.mock('../models/company', () => ({ findOne: jest.fn() }));
jest.mock('../models/User', () => ({ findOne: jest.fn(), find: jest.fn() }));
jest.mock('../models/AIConfig', () => ({ find: jest.fn() }));
jest.mock('../models/AIInsight', () => ({ findOneAndUpdate: jest.fn(), updateMany: jest.fn() }));
jest.mock('../models/AIActivity', () => ({ create: jest.fn() }));
jest.mock('../models/Notification', () => ({ exists: jest.fn() }));
jest.mock('../models/Subscription', () => ({ findOne: jest.fn() }));
jest.mock('../models/Branch', () => ({ find: jest.fn() }));
jest.mock('../services/notificationService', () => ({ notifyUsers: jest.fn() }));
jest.mock('../services/businessIntelligenceService', () => ({ getSnapshot: jest.fn(), getFindings: jest.fn() }));

const Company = require('../models/company');
const User = require('../models/User');
const AIConfig = require('../models/AIConfig');
const AIInsight = require('../models/AIInsight');
const AIActivity = require('../models/AIActivity');
const Notification = require('../models/Notification');
const Subscription = require('../models/Subscription');
const Branch = require('../models/Branch');
const { notifyUsers } = require('../services/notificationService');
const businessIntelligence = require('../services/businessIntelligenceService');
const { runScheduledMonitoring } = require('../services/aiMonitoringService');

describe('scheduled AI monitoring entitlement', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        AIConfig.find.mockReturnValue({ lean: jest.fn().mockResolvedValue([{ company: 'company-1', enabled: true, automation: true }]) });
        Company.findOne.mockReturnValue({ select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue({ _id: 'company-1' }) }) });
        Subscription.findOne.mockReturnValue({ populate: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue({ status: 'active', expiresAt: null, plan: { features: ['ai_general_manager'] } }) }) });
        User.findOne.mockReturnValue({ sort: jest.fn().mockReturnThis(), select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue({ _id: 'employer-1', role: 'employer', company: 'company-1' }) }) });
        businessIntelligence.getSnapshot.mockResolvedValue({ scope: { branch: null }, current: {} });
        businessIntelligence.getFindings.mockResolvedValue([]);
        AIActivity.create.mockResolvedValue({});
        AIInsight.updateMany.mockResolvedValue({ modifiedCount: 0 });
        Branch.find.mockReturnValue({ select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue([]) }) });
    });

    test('does not analyze or notify a company whose plan lacks Master AI', async () => {
        Subscription.findOne.mockReturnValue({ populate: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue({ status: 'active', plan: { features: ['ai'] } }) }) });
        await expect(runScheduledMonitoring()).resolves.toEqual({ checked: 0, alerts: 0, escalated: 0 });
        expect(businessIntelligence.getSnapshot).not.toHaveBeenCalled();
        expect(User.findOne).not.toHaveBeenCalled();
    });

    test('runs only for an active subscription carrying the Master AI feature', async () => {
        await expect(runScheduledMonitoring()).resolves.toEqual({ checked: 1, alerts: 0, escalated: 0 });
        expect(Subscription.findOne).toHaveBeenCalledWith({ company: 'company-1', status: { $in: ['active', 'trial', 'grace_period'] } });
        expect(businessIntelligence.getSnapshot).toHaveBeenCalledTimes(1);
        expect(AIActivity.create).toHaveBeenCalledWith(expect.objectContaining({ company: 'company-1', action: 'scheduled_monitoring' }));
    });

    test('sends branch stock alerts to that branch manager only when manager access is enabled', async () => {
        AIConfig.find.mockReturnValue({ lean: jest.fn().mockResolvedValue([{ company: 'company-1', enabled: true, automation: true, managerAccess: true }]) });
        Branch.find.mockReturnValue({ select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue([{ _id: 'branch-1' }]) }) });
        User.find.mockReturnValue({ select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue([{ _id: 'manager-1' }]) }) });
        AIInsight.findOneAndUpdate.mockResolvedValue({ _id: 'insight-1', status: 'open', createdAt: new Date() });
        Notification.exists.mockResolvedValue(false);
        businessIntelligence.getFindings
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([{ kind: 'anomaly', priority: 'high', title: 'Products are out of stock', summary: 'Branch stock needs review.' }]);

        const result = await runScheduledMonitoring();
        expect(result).toEqual({ checked: 2, alerts: 1, escalated: 0 });
        expect(notifyUsers).toHaveBeenCalledWith(expect.objectContaining({ company: 'company-1', userIds: ['manager-1'], entityId: 'insight-1' }));
        expect(AIInsight.findOneAndUpdate).toHaveBeenCalledWith(
            expect.objectContaining({ company: 'company-1', branch: 'branch-1', status: { $in: ['open', 'acknowledged'] } }), expect.any(Object), expect.any(Object)
        );
    });

    test('escalates an unresolved high priority branch alert to the employer after the configured delay once', async () => {
        AIConfig.find.mockReturnValue({ lean: jest.fn().mockResolvedValue([{ company: 'company-1', enabled: true, automation: true, managerAccess: true, alertEscalationHours: 1 }]) });
        Branch.find.mockReturnValue({ select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue([{ _id: 'branch-1', name: 'Central' }]) }) });
        User.find.mockReturnValue({ select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue([{ _id: 'manager-1' }]) }) });
        const oldCreatedAt = new Date(Date.now() - 2 * 60 * 60 * 1000);
        AIInsight.findOneAndUpdate.mockResolvedValue({ _id: 'insight-old', status: 'open', createdAt: oldCreatedAt });
        Notification.exists.mockResolvedValue(false);
        businessIntelligence.getFindings
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([{ kind: 'anomaly', priority: 'high', title: 'Products are out of stock', summary: 'Branch stock needs urgent review.' }]);

        const result = await runScheduledMonitoring();
        expect(result).toEqual({ checked: 2, alerts: 2, escalated: 1 });
        expect(notifyUsers).toHaveBeenCalledTimes(2);
        expect(notifyUsers).toHaveBeenLastCalledWith(expect.objectContaining({
            userIds: ['employer-1'], title: 'Escalated: Products are out of stock', message: expect.stringContaining('Central'), entityId: 'insight-old'
        }));
        expect(AIActivity.create).toHaveBeenCalledWith(expect.objectContaining({ action: 'alert_escalated', status: 'completed' }));
    });

    test('does not re-notify acknowledged alerts and resolves stale high priority findings', async () => {
        AIInsight.findOneAndUpdate.mockResolvedValue({ _id: 'insight-acked', status: 'acknowledged', createdAt: new Date(Date.now() - 48 * 60 * 60 * 1000) });
        businessIntelligence.getFindings.mockResolvedValue([{ kind: 'anomaly', priority: 'high', title: 'Revenue declined materially', summary: 'Review.' }]);
        await expect(runScheduledMonitoring()).resolves.toEqual({ checked: 1, alerts: 0, escalated: 0 });
        expect(notifyUsers).not.toHaveBeenCalled();
        expect(AIInsight.updateMany).toHaveBeenCalledWith(expect.objectContaining({ status: { $in: ['open', 'acknowledged'] }, title: { $nin: ['Revenue declined materially'] } }), expect.any(Object));
    });
});
