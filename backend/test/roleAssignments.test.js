const { authorizeFunction, authorizeTask, authorizeMainStock } = require('../middleware/auth');
const { canSelfAttend } = require('../services/attendanceService');

function invoke(middleware, user) {
    const req = { user };
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    const next = jest.fn();
    middleware(req, res, next);
    return { req, res, next };
}

describe('company role and delegated task assignment gates', () => {
    test('active employee role grants its function while an assigned but inactive role does not', () => {
        expect(invoke(authorizeFunction('manager'), { role: 'employee', activeRoles: ['manager'] }).next).toHaveBeenCalled();
        expect(invoke(authorizeFunction('manager'), { role: 'employee', roles: ['manager'], activeRoles: [] }).res.status).toHaveBeenCalledWith(403);
    });
    test('delegated tasks take effect immediately and disabled tasks are rejected', () => {
        expect(invoke(authorizeTask('accounting.create'), { role: 'employee', delegatedPermissions: [{ key: 'accounting.create', enabled: true }] }).next).toHaveBeenCalled();
        expect(invoke(authorizeTask('accounting.create'), { role: 'employee', delegatedPermissions: [{ key: 'accounting.create', enabled: false }] }).res.status).toHaveBeenCalledWith(403);
        expect(invoke(authorizeTask('stock'), { role: 'employee', activeRoles: ['stock'] }).next).toHaveBeenCalled();
        expect(invoke(authorizeTask('stock'), { role: 'employee', activeRoles: ['main_stock'] }).next).toHaveBeenCalled();
    });
    test('main stock access requires both active stock function and designated status', () => {
        expect(invoke(authorizeMainStock, { role: 'employee', activeRoles: ['stock'], isMainStock: true }).next).toHaveBeenCalled();
        expect(invoke(authorizeMainStock, { role: 'employee', activeRoles: ['stock'], isMainStock: false }).res.status).toHaveBeenCalledWith(403);
        expect(invoke(authorizeMainStock, { role: 'employer' }).next).toHaveBeenCalled();
    });
    test('employer attendance requires a verified shared-phone kiosk context', () => {
        expect(canSelfAttend({}, { role: 'employee' })).toBe(true);
        expect(canSelfAttend({}, { role: 'employer' })).toBe(false);
        expect(canSelfAttend({ passkeyVerified: true, attendanceDevice: { _id: 'd' }, attendanceBranch: 'b' }, { role: 'employer' })).toBe(true);
    });
});
