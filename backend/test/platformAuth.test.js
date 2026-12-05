const jwt = require('jsonwebtoken');
const PlatformAdmin = require('../models/PlatformAdmin');
const PlatformSession = require('../models/PlatformSession');
const { protectPlatform } = require('../middleware/platformAuth');

describe('platform session authorization', () => {
    const secret = 'test-platform-secret-with-sufficient-length';
    const adminId = '65a000000000000000000001';
    afterEach(() => { jest.restoreAllMocks(); delete process.env.PLATFORM_JWT_SECRET; });

    function invoke({ token, admin, session, path = '/companies' }) {
        const req = { headers: { authorization: `Bearer ${token}` }, path };
        const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
        const next = jest.fn();
        jest.spyOn(PlatformAdmin, 'findById').mockResolvedValue(admin);
        jest.spyOn(PlatformSession, 'findOne').mockReturnValue({ select: jest.fn().mockResolvedValue(session) });
        return protectPlatform(req, res, next).then(() => ({ req, res, next }));
    }

    test('accepts a valid tracked session for an active platform account', async () => {
        process.env.PLATFORM_JWT_SECRET = secret;
        const token = jwt.sign({ id: adminId, sessionVersion: 2, jti: 'unique-session-id' }, secret);
        const result = await invoke({ token, admin: { _id: adminId, isActive: true, sessionVersion: 2, role: 'analytics_super_admin' }, session: { _id: 'session-id' } });
        expect(result.next).toHaveBeenCalledTimes(1);
        expect(result.req.platformSession._id).toBe('session-id');
    });

    test('denies a directly replayed token after its session has been revoked', async () => {
        process.env.PLATFORM_JWT_SECRET = secret;
        const token = jwt.sign({ id: adminId, sessionVersion: 2, jti: 'revoked-session-id' }, secret);
        const result = await invoke({ token, admin: { _id: adminId, isActive: true, sessionVersion: 2 }, session: null });
        expect(result.next).not.toHaveBeenCalled();
        expect(result.res.statusCode).toBe(401);
    });

    test('denies older token versions after account role or access changes', async () => {
        process.env.PLATFORM_JWT_SECRET = secret;
        const token = jwt.sign({ id: adminId, sessionVersion: 1, jti: 'old-session-id' }, secret);
        const result = await invoke({ token, admin: { _id: adminId, isActive: true, sessionVersion: 2 }, session: { _id: 'session-id' } });
        expect(result.next).not.toHaveBeenCalled();
        expect(result.res.statusCode).toBe(401);
        expect(PlatformSession.findOne).not.toHaveBeenCalled();
    });
});
