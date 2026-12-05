const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const PlatformAdmin = require('../models/PlatformAdmin');
const PlatformSession = require('../models/PlatformSession');
const PlatformAuditLog = require('../models/PlatformAuditLog');
const PlatformSetting = require('../models/PlatformSetting');
const platformRoutes = require('../routes/platform');

describe('platform API direct permission checks', () => {
    const secret = 'test-platform-api-secret-sufficient-length';
    const adminId = '65a000000000000000000002';
    const app = express();
    app.use(express.json());
    app.use('/api/platform', platformRoutes);

    beforeEach(() => {
        process.env.PLATFORM_JWT_SECRET = secret;
        jest.spyOn(PlatformSession, 'findOne').mockReturnValue({ select: jest.fn().mockResolvedValue({ _id: 'valid-session' }) });
    });
    afterEach(() => { jest.restoreAllMocks(); delete process.env.PLATFORM_JWT_SECRET; });

    async function call(role, method, path, body) {
        jest.spyOn(PlatformAdmin, 'findById').mockResolvedValue({ _id: adminId, role, isActive: true, sessionVersion: 1, requirePasswordChange: false });
        const token = jwt.sign({ id: adminId, sessionVersion: 1, jti: 'test-jti' }, secret);
        let req = request(app)[method](path).set('Authorization', `Bearer ${token}`);
        if (body) req = req.send(body);
        return req;
    }

    test('support cannot call the platform payment list directly', async () => {
        const response = await call('support_agent', 'get', '/api/platform/payments');
        expect(response.status).toBe(403);
    });

    test('public branding endpoint exposes only public name and contact fields', async () => {
        jest.spyOn(PlatformSetting, 'findOne').mockReturnValue({ select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue({ platformName: 'Acme Suite', contactEmail: 'help@example.test', supportUrl: 'https://help.example.test', mobileMoneyUssdCode: '*123#' }) }) });
        const response = await request(app).get('/api/platform/public-settings');
        expect(response.status).toBe(200);
        expect(response.body.settings).toEqual({ platformName: 'Acme Suite', contactEmail: 'help@example.test', supportUrl: 'https://help.example.test' });
        expect(response.body.settings.mobileMoneyUssdCode).toBeUndefined();
    });

    test('billing manager cannot create platform administrator accounts directly', async () => {
        const response = await call('billing_manager', 'post', '/api/platform/admins', { name: 'Attempt', email: 'attempt@example.test', role: 'support_agent' });
        expect(response.status).toBe(403);
    });

    test('auditor cannot submit payment approvals directly', async () => {
        const response = await call('auditor', 'post', '/api/platform/payments/65a000000000000000000003/verify', {});
        expect(response.status).toBe(403);
    });

    test('technical admin cannot read customer company details through platform APIs', async () => {
        const response = await call('technical_admin', 'get', '/api/platform/companies/65a000000000000000000004');
        expect(response.status).toBe(403);
    });

    test('login issues a tracked HttpOnly cookie and does not return the bearer token to JavaScript', async () => {
        const admin = { _id: adminId, name: 'Platform Owner', email: 'owner@example.test', role: 'analytics_super_admin', isActive: true, requirePasswordChange: false, sessionVersion: 0, comparePassword: jest.fn().mockResolvedValue(true), save: jest.fn().mockResolvedValue(undefined) };
        jest.spyOn(PlatformAdmin, 'findOne').mockReturnValue({ select: jest.fn().mockResolvedValue(admin) });
        jest.spyOn(PlatformSession, 'create').mockResolvedValue({});
        jest.spyOn(PlatformAuditLog, 'create').mockResolvedValue({});
        const response = await request(app).post('/api/platform/auth/login').send({ email: 'owner@example.test', password: 'correct-password' });
        expect(response.status).toBe(200);
        expect(response.body.token).toBeUndefined();
        expect(response.headers['set-cookie'][0]).toMatch(/sgp_platform_session=.*HttpOnly.*SameSite=Strict/);
        expect(PlatformSession.create).toHaveBeenCalledWith(expect.objectContaining({ admin: adminId, jtiHash: expect.any(String), expiresAt: expect.any(Date) }));
        jest.spyOn(PlatformAdmin, 'findById').mockResolvedValue(admin);
        const cookie = response.headers['set-cookie'][0].split(';')[0];
        const me = await request(app).get('/api/platform/me').set('Cookie', cookie);
        expect(me.status).toBe(200);
        expect(me.body.admin.email).toBe('owner@example.test');
    });
});
