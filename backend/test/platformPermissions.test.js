const { platformPermission, PLATFORM_ROLE_PERMISSIONS } = require('../middleware/platformAuth');

function runPermission(role, ...permission) {
    const req = { platformAdmin: { role } };
    const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
    let nextCalled = false;
    platformPermission(...permission)(req, res, () => { nextCalled = true; });
    return { res, nextCalled };
}

describe('platform permission enforcement', () => {
    test('analytics administrator has access to all platform API permissions', () => {
        expect(runPermission('analytics_super_admin', 'payment.review').nextCalled).toBe(true);
        expect(runPermission('analytics_super_admin', 'accounts.manage').nextCalled).toBe(true);
    });

    test('billing manager can review platform payments but cannot manage platform accounts', () => {
        expect(runPermission('billing_manager', 'payment.review').nextCalled).toBe(true);
        const denied = runPermission('billing_manager', 'accounts.manage');
        expect(denied.nextCalled).toBe(false);
        expect(denied.res.statusCode).toBe(403);
    });

    test('support agents cannot access platform payment review or customer-company data routes', () => {
        expect(runPermission('support_agent', 'support.manage').nextCalled).toBe(true);
        expect(runPermission('support_agent', 'payment.read').res.statusCode).toBe(403);
        expect(runPermission('support_agent', 'company.read').nextCalled).toBe(true);
    });

    test('auditors have read-only platform audit access', () => {
        expect(runPermission('auditor', 'platform.audit.read').nextCalled).toBe(true);
        expect(runPermission('auditor', 'payment.review').res.statusCode).toBe(403);
        expect(PLATFORM_ROLE_PERMISSIONS.auditor).not.toContain('*');
    });

    test('operations administrators can manage account operations without payment access', () => {
        expect(runPermission('operations_admin', 'incident.manage').nextCalled).toBe(true);
        expect(runPermission('operations_admin', 'datarequest.manage').nextCalled).toBe(true);
        expect(runPermission('operations_admin', 'payment.read').res.statusCode).toBe(403);
    });

    test('technical administrators can read health and manage technical metadata without company access', () => {
        expect(runPermission('technical_admin', 'health.read').nextCalled).toBe(true);
        expect(runPermission('technical_admin', 'feature.manage').nextCalled).toBe(true);
        expect(runPermission('technical_admin', 'company.read').res.statusCode).toBe(403);
    });

    test('auditors can read data request metadata but cannot change it', () => {
        expect(runPermission('auditor', 'datarequest.read').nextCalled).toBe(true);
        expect(runPermission('auditor', 'datarequest.manage').res.statusCode).toBe(403);
    });
});
