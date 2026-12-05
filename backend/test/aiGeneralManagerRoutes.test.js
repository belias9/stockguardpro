const express = require('express');
const request = require('supertest');

let mockCurrentUser;

jest.mock('../middleware/auth', () => ({
    protect: (req, res, next) => { req.user = mockCurrentUser; next(); },
    authorizeBranch: (req, res, next) => next(),
    authorize: (...roles) => (req, res, next) => roles.includes(req.user.role) ? next() : res.status(403).json({ success: false, error: 'denied' }),
    authorizeFunction: () => (req, res, next) => next()
}));
jest.mock('../middleware/ratelimiter', () => ({ aiLimiter: (req, res, next) => next() }));
jest.mock('../models/AIConfig', () => ({ findOneAndUpdate: jest.fn() }));
jest.mock('../models/AIInsight', () => ({ find: jest.fn(), findOneAndUpdate: jest.fn() }));
jest.mock('../models/Subscription', () => ({ findOne: jest.fn() }));
jest.mock('../models/AIActivity', () => ({ create: jest.fn(), find: jest.fn() }));
jest.mock('../models/AIApproval', () => ({ find: jest.fn() }));
jest.mock('../models/AIReceiptInvestigation', () => ({ find: jest.fn(), findOneAndUpdate: jest.fn() }));
jest.mock('../services/ai/generalManagerCore', () => ({ getAssessment: jest.fn() }));
jest.mock('../services/businessIntelligenceService', () => ({ getCalendarComparison: jest.fn() }));

const AIConfig = require('../models/AIConfig');
const AIInsight = require('../models/AIInsight');
const Subscription = require('../models/Subscription');
const AIActivity = require('../models/AIActivity');
const AIApproval = require('../models/AIApproval');
const AIReceiptInvestigation = require('../models/AIReceiptInvestigation');
const generalManagerCore = require('../services/ai/generalManagerCore');
const businessIntelligence = require('../services/businessIntelligenceService');

function config(value = {}) {
    AIConfig.findOneAndUpdate.mockReturnValue({ lean: jest.fn().mockResolvedValue({ enabled: true, managerAccess: false, provider: 'deterministic', ...value }) });
}

function subscription(value = {}) {
    Subscription.findOne.mockReturnValue({ populate: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue({ status: 'active', plan: { features: ['ai_general_manager'] }, ...value }) }) });
}

describe('AI General Manager direct route controls', () => {
    let app;
    beforeAll(() => { app = express(); app.use(express.json()); app.use('/api/ai', require('../routes/shared/ai')); });
    beforeEach(() => { jest.clearAllMocks(); mockCurrentUser = { _id: 'user-a', company: 'company-a', role: 'employee', activeRoles: ['sales'], branch: 'branch-a' }; config(); subscription(); });

    test('an ordinary employee cannot access General Manager status', async () => {
        const response = await request(app).get('/api/ai/general-manager/status');
        expect(response.status).toBe(403);
    });

    test('employer access is allowed and remains company-scoped', async () => {
        mockCurrentUser = { _id: 'employer-a', company: 'company-a', role: 'employer', branch: null };
        const response = await request(app).get('/api/ai/general-manager/status');
        expect(response.status).toBe(200);

        AIInsight.find.mockReturnValue({ sort: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue([]) });
        await request(app).get('/api/ai/general-manager/insights');
        expect(AIInsight.find).toHaveBeenCalledWith({ company: 'company-a' });
    });

    test('employer can open status and settings when the subscribed General Manager is disabled', async () => {
        mockCurrentUser = { _id: 'employer-a', company: 'company-a', role: 'employer', branch: null };
        config({ enabled: false });
        const response = await request(app).get('/api/ai/general-manager/status');
        expect(response.status).toBe(200);
        expect(response.body.aiEnabled).toBe(false);
        expect(response.body.allowedServices.length).toBeGreaterThan(0);
    });

    test('status reports an empty selected service set so the employer UI can explain the plan configuration', async () => {
        mockCurrentUser = { _id: 'employer-a', company: 'company-a', role: 'employer', branch: null };
        subscription({ plan: { name: 'Master AI plan', features: ['ai_general_manager'], aiServices: [] } });
        const response = await request(app).get('/api/ai/general-manager/status');
        expect(response.status).toBe(200);
        expect(response.body).toMatchObject({ planName: 'Master AI plan', allowedServices: [] });
    });

    test('manager access requires the employer company setting', async () => {
        mockCurrentUser = { _id: 'manager-a', company: 'company-a', role: 'employee', activeRoles: ['manager'], branch: 'branch-a' };
        config({ managerAccess: false });
        expect((await request(app).get('/api/ai/general-manager/status')).status).toBe(403);
        config({ managerAccess: true });
        expect((await request(app).get('/api/ai/general-manager/status')).status).toBe(200);
    });

    test('General Manager is denied when the subscription plan has no AI feature', async () => {
        mockCurrentUser = { _id: 'employer-a', company: 'company-a', role: 'employer', branch: null };
        subscription({ plan: { features: ['inventory', 'attendance'] } });
        const response = await request(app).get('/api/ai/general-manager/status');
        expect(response.status).toBe(402);
        expect(response.body.code).toBe('AI_GENERAL_MANAGER_PLAN_REQUIRED');
    });

    test('plan gate explains that a pending subscription is not yet entitled', async () => {
        mockCurrentUser = { _id: 'employer-a', company: 'company-a', role: 'employer', branch: null };
        subscription({ status: 'pending_payment', plan: { name: 'Master AI plan', features: ['ai_general_manager'] } });
        const response = await request(app).get('/api/ai/general-manager/status');
        expect(response.status).toBe(402);
        expect(response.body).toMatchObject({ subscriptionStatus: 'pending_payment', planName: 'Master AI plan', planIncludesGeneralManager: true });
    });

    test('a subscribed service cannot be called when it was not selected for the plan', async () => {
        mockCurrentUser = { _id: 'employer-a', company: 'company-a', role: 'employer', branch: null };
        subscription({ plan: { features: ['ai_general_manager'], aiServices: ['sales_intelligence'] } });
        const response = await request(app).get('/api/ai/general-manager/financial');
        expect(response.status).toBe(403);
        expect(response.body.code).toBe('AI_SERVICE_NOT_IN_PLAN');
        expect(response.body.service).toBe('financial_intelligence');
    });

    test('authorized employer receives the consolidated business assessment', async () => {
        mockCurrentUser = { _id: 'employer-a', company: 'company-a', role: 'employer', branch: null };
        const assessment = { unavailableEngines: [], architecture: { activeCount: 20 }, scope: { company: 'company-a', branch: null } };
        generalManagerCore.getAssessment.mockResolvedValue(assessment);
        AIActivity.create.mockResolvedValue({});
        const response = await request(app).get('/api/ai/general-manager/assessment?days=45');
        expect(response.status).toBe(200);
        expect(response.body.assessment).toEqual(assessment);
        expect(generalManagerCore.getAssessment).toHaveBeenCalledWith(expect.objectContaining({ user: mockCurrentUser }), expect.any(Object), { days: '45' });
        expect(AIActivity.create).toHaveBeenCalledWith(expect.objectContaining({ company: 'company-a', action: 'general_manager_assessment', status: 'completed' }));
    });

    test('manager receipt inspection update is constrained to the manager branch', async () => {
        mockCurrentUser = { _id: 'manager-a', firstName: 'Branch', lastName: 'Manager', company: 'company-a', role: 'employee', activeRoles: ['manager'], branch: 'branch-a' };
        config({ managerAccess: true });
        subscription({ plan: { features: ['ai_general_manager'], aiServices: ['receipt_investigations'] } });
        AIReceiptInvestigation.findOneAndUpdate.mockReturnValue({ lean: jest.fn().mockResolvedValue({ _id: 'investigation-a', branch: 'branch-a', faultStatus: 'confirmed_correct' }) });
        AIActivity.create.mockResolvedValue({});

        const response = await request(app).patch('/api/ai/general-manager/receipt-investigations/investigation-a').send({ faultStatus: 'confirmed_correct', inspectionNotes: 'Checked source receipt.' });
        expect(response.status).toBe(200);
        expect(AIReceiptInvestigation.findOneAndUpdate).toHaveBeenCalledWith(
            { _id: 'investigation-a', company: 'company-a', inspectionStatus: 'awaiting_inspection', branch: 'branch-a' }, expect.any(Object), expect.any(Object)
        );
    });

    test('receipt investigation requires notes and cannot overwrite a completed inspection', async () => {
        mockCurrentUser = { _id: 'manager-a', firstName: 'Branch', lastName: 'Manager', company: 'company-a', role: 'employee', activeRoles: ['manager'], branch: 'branch-a' };
        config({ managerAccess: true });
        subscription({ plan: { features: ['ai_general_manager'], aiServices: ['receipt_investigations'] } });
        const missingNotes = await request(app).patch('/api/ai/general-manager/receipt-investigations/investigation-a').send({ faultStatus: 'confirmed_faulty' });
        expect(missingNotes.status).toBe(400);
        expect(AIReceiptInvestigation.findOneAndUpdate).not.toHaveBeenCalled();

        AIReceiptInvestigation.findOneAndUpdate.mockReturnValue({ lean: jest.fn().mockResolvedValue(null) });
        const alreadyInspected = await request(app).patch('/api/ai/general-manager/receipt-investigations/investigation-a').send({ faultStatus: 'confirmed_correct', inspectionNotes: 'Reviewed transaction evidence.' });
        expect(alreadyInspected.status).toBe(404);
        expect(AIReceiptInvestigation.findOneAndUpdate).toHaveBeenCalledWith(
            expect.objectContaining({ inspectionStatus: 'awaiting_inspection' }), expect.any(Object), expect.any(Object)
        );
    });

    test('manager insight acknowledgement only updates open findings in their own branch', async () => {
        mockCurrentUser = { _id: 'manager-a', company: 'company-a', role: 'employee', activeRoles: ['manager'], branch: 'branch-a' };
        config({ managerAccess: true });
        subscription({ plan: { features: ['ai_general_manager'], aiServices: ['business_overview'] } });
        AIInsight.findOneAndUpdate.mockReturnValue({ lean: jest.fn().mockResolvedValue({ _id: 'insight-a', branch: 'branch-a', status: 'acknowledged' }) });
        AIActivity.create.mockResolvedValue({});
        const response = await request(app).post('/api/ai/general-manager/insights/insight-a/acknowledge').send({});
        expect(response.status).toBe(200);
        expect(AIInsight.findOneAndUpdate).toHaveBeenCalledWith(
            { _id: 'insight-a', company: 'company-a', status: 'open', branch: 'branch-a' }, expect.any(Object), expect.any(Object)
        );
    });

    test('calendar comparisons use equivalent periods and remove metrics outside selected services', async () => {
        mockCurrentUser = { _id: 'employer-a', company: 'company-a', role: 'employer', branch: null };
        subscription({ plan: { features: ['ai_general_manager'], aiServices: ['business_overview', 'sales_intelligence'] } });
        businessIntelligence.getCalendarComparison.mockResolvedValue({
            period: 'month', timeZone: 'Africa/Douala', currentRange: { start: new Date('2026-11-01'), end: new Date('2026-12-01') }, previousRange: { start: new Date('2026-10-01'), end: new Date('2026-11-01') },
            current: { revenue: 100, expenses: 20, purchaseSpend: 30, inventory: { quantity: 4 } },
            previous: { revenue: 80, expenses: 10, purchaseSpend: 15, inventory: { quantity: 5 } },
            comparison: { revenuePercent: 25, expensePercent: 100, purchaseSpendPercent: 100 }
        });
        const response = await request(app).get('/api/ai/general-manager/comparison?period=month');
        expect(response.status).toBe(200);
        expect(businessIntelligence.getCalendarComparison).toHaveBeenCalledWith(expect.objectContaining({ user: mockCurrentUser }), 'month');
        expect(response.body.comparison.current).toMatchObject({ revenue: 100 });
        expect(response.body.comparison.current).not.toHaveProperty('expenses');
        expect(response.body.comparison.current).not.toHaveProperty('purchaseSpend');
        expect(response.body.comparison.current).not.toHaveProperty('inventory');
        expect(response.body.comparison.comparison).toEqual({ revenuePercent: 25 });
    });

    test('manager AI activity and approvals are queried only for their assigned branch', async () => {
        mockCurrentUser = { _id: 'manager-a', company: 'company-a', role: 'employee', activeRoles: ['manager'], branch: 'branch-a' };
        config({ managerAccess: true });
        subscription({ plan: { features: ['ai_general_manager'], aiServices: ['business_chat'] } });
        AIActivity.find.mockReturnValue({ sort: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue([]) });
        AIApproval.find.mockReturnValue({ sort: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue([]) });

        expect((await request(app).get('/api/ai/general-manager/activity')).status).toBe(200);
        expect(AIActivity.find).toHaveBeenCalledWith({ company: 'company-a', branch: 'branch-a' });
        expect((await request(app).get('/api/ai/general-manager/approvals')).status).toBe(200);
        expect(AIApproval.find).toHaveBeenCalledWith({ company: 'company-a', branch: 'branch-a' });
    });

    test('employer keeps company-wide AI activity and approval visibility when no branch is selected', async () => {
        mockCurrentUser = { _id: 'employer-a', company: 'company-a', role: 'employer', branch: null };
        subscription({ plan: { features: ['ai_general_manager'], aiServices: ['business_chat'] } });
        AIActivity.find.mockReturnValue({ sort: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue([]) });
        AIApproval.find.mockReturnValue({ sort: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue([]) });

        expect((await request(app).get('/api/ai/general-manager/activity')).status).toBe(200);
        expect(AIActivity.find).toHaveBeenCalledWith({ company: 'company-a' });
        expect((await request(app).get('/api/ai/general-manager/approvals')).status).toBe(200);
        expect(AIApproval.find).toHaveBeenCalledWith({ company: 'company-a' });
    });
});
