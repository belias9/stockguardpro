const { alphaCode } = require('../services/sequenceService');
const { authorizeMainStock, protect } = require('../middleware/auth');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Company = require('../models/company');

describe('stock workflow permissions and codes', () => {
    test('formats sequential codes with base-36 suffixes', () => {
        expect(alphaCode(1, 3)).toBe('001');
        expect(alphaCode(10, 3)).toBe('00A');
        expect(alphaCode(36, 3)).toBe('010');
    });

    test('only main stock personnel and employers may confirm stock entries', () => {
        const attempt = user => {
            const req = { user };
            const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
            const next = jest.fn();
            authorizeMainStock(req, res, next);
            return { res, next };
        };

        expect(attempt({ role: 'employee', activeRoles: ['stock'], isMainStock: true }).next).toHaveBeenCalled();
        expect(attempt({ role: 'employee', activeRoles: ['stock'], isMainStock: false }).res.status).toHaveBeenCalledWith(403);
        expect(attempt({ role: 'employee', activeRoles: ['manager'] }).res.status).toHaveBeenCalledWith(403);
        expect(attempt({ role: 'employer' }).next).toHaveBeenCalled();
    });

    test('blocks existing sessions when platform access for the company is suspended', async () => {
        const originalSecret = process.env.JWT_SECRET;
        process.env.JWT_SECRET = 'test-only-company-jwt-secret';
        const user = { _id: 'user-id', company: 'company-id', role: 'employer', isActive: true };
        jest.spyOn(User, 'findById').mockReturnValue({ select: jest.fn().mockResolvedValue(user) });
        jest.spyOn(Company, 'findById').mockReturnValue({ select: jest.fn().mockResolvedValue({ isActive: false }) });
        const req = { headers: { authorization: `Bearer ${jwt.sign({ id: user._id }, process.env.JWT_SECRET)}` }, baseUrl: '/api/accounting', path: '/' };
        const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
        const next = jest.fn();

        await protect(req, res, next);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(next).not.toHaveBeenCalled();
        process.env.JWT_SECRET = originalSecret;
        jest.restoreAllMocks();
    });
});
