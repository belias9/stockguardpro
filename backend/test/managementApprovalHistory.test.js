const express = require('express');
const request = require('supertest');

let mockCurrentUser;
jest.mock('../middleware/auth', () => ({ protect: (req, res, next) => { req.user = mockCurrentUser; next(); } }));
jest.mock('../models/ManagementApproval', () => ({ find: jest.fn() }));
jest.mock('../models/User', () => ({}));

const ManagementApproval = require('../models/ManagementApproval');

describe('management approval history endpoint', () => {
    let app;
    beforeAll(() => { app = express(); app.use('/api/management-approvals', require('../routes/employer/managementApprovals')); });
    beforeEach(() => {
        jest.clearAllMocks();
        mockCurrentUser = { _id: 'manager-1', company: 'company-1', role: 'employee', activeRoles: ['manager'], branch: 'branch-1' };
        const query = { populate: jest.fn().mockReturnThis(), sort: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue([]) };
        ManagementApproval.find.mockReturnValue(query);
    });

    test('manager can request a dated decision history only for their company branch', async () => {
        const response = await request(app).get('/api/management-approvals?status=all&startDate=2026-10-01T00:00:00.000Z&endDate=2026-10-31T23:59:59.999Z');
        expect(response.status).toBe(200);
        expect(ManagementApproval.find).toHaveBeenCalledWith({
            company: 'company-1', branch: 'branch-1',
            createdAt: { $gte: new Date('2026-10-01T00:00:00.000Z'), $lte: new Date('2026-10-31T23:59:59.999Z') }
        });
    });

    test('rejects unsupported history filters', async () => {
        const response = await request(app).get('/api/management-approvals?status=deleted');
        expect(response.status).toBe(400);
        expect(ManagementApproval.find).not.toHaveBeenCalled();
    });
});
