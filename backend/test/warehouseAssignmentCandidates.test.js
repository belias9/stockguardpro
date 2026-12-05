const express = require('express');
const request = require('supertest');

let mockCurrentUser;
jest.mock('../middleware/auth', () => ({
    protect: (req, res, next) => { req.user = mockCurrentUser; next(); },
    authorize: (...roles) => (req, res, next) => roles.includes(req.user.role) ? next() : res.status(403).json({ success: false })
}));
jest.mock('../models/Warehouse', () => ({ findOne: jest.fn() }));
jest.mock('../models/User', () => ({ find: jest.fn() }));
jest.mock('../models/company', () => ({ findById: jest.fn() }));
jest.mock('../models/ManagementApproval', () => ({ create: jest.fn() }));
jest.mock('../services/warehouseService', () => ({ listWarehouses: jest.fn() }));

const Warehouse = require('../models/Warehouse');
const User = require('../models/User');
const Company = require('../models/company');

describe('warehouse assignment candidate scope', () => {
    let app;
    beforeAll(() => { app = express(); app.use('/api/warehouses', require('../routes/employer/warehouses')); });
    beforeEach(() => {
        jest.clearAllMocks();
        Warehouse.findOne.mockReturnValue({ select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue({ _id: 'warehouse-1', branch: 'branch-1' }) }) });
        User.find.mockReturnValue({ select: jest.fn().mockReturnThis(), sort: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue([{ _id: 'employee-1', activeRoles: ['stock'] }]) });
    });

    test('employer receives only eligible employees from the requested warehouse branch', async () => {
        mockCurrentUser = { _id: 'employer-1', company: 'company-1', role: 'employer' };
        const response = await request(app).get('/api/warehouses/warehouse-1/assignment-candidates');
        expect(response.status).toBe(200);
        expect(response.body.users).toHaveLength(1);
        expect(Warehouse.findOne).toHaveBeenCalledWith({ _id: 'warehouse-1', company: 'company-1', isActive: true });
        expect(User.find).toHaveBeenCalledWith(expect.objectContaining({ company: 'company-1', branch: 'branch-1', role: 'employee', isActive: true, activeRoles: { $in: ['manager', 'stock', 'main_stock'] } }));
    });

    test('branch manager candidate lookup is restricted to the manager branch and warehouse permission', async () => {
        mockCurrentUser = { _id: 'manager-1', company: 'company-1', role: 'employee', activeRoles: ['manager'], branch: 'branch-1' };
        Company.findById.mockReturnValue({ select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue({ settings: { managerAccess: { warehouses: true } } }) }) });
        const response = await request(app).get('/api/warehouses/warehouse-1/assignment-candidates');
        expect(response.status).toBe(200);
        expect(Warehouse.findOne).toHaveBeenCalledWith({ _id: 'warehouse-1', company: 'company-1', isActive: true, branch: 'branch-1' });
        expect(User.find).toHaveBeenCalledWith(expect.objectContaining({ branch: 'branch-1' }));
    });

    test('manager without warehouse page permission cannot enumerate candidates', async () => {
        mockCurrentUser = { _id: 'manager-1', company: 'company-1', role: 'employee', activeRoles: ['manager'], branch: 'branch-1' };
        Company.findById.mockReturnValue({ select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue({ settings: { managerAccess: { warehouses: false } } }) }) });
        const response = await request(app).get('/api/warehouses/warehouse-1/assignment-candidates');
        expect(response.status).toBe(403);
        expect(Warehouse.findOne).not.toHaveBeenCalled();
        expect(User.find).not.toHaveBeenCalled();
    });
});
