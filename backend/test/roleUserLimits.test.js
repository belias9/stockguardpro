const Company = require('../models/company');
const User = require('../models/User');

describe('role user capacity configuration', () => {
    test('has explicit defaults and zero remains the unlimited sentinel', () => {
        expect(Company.DEFAULT_ROLE_LIMITS).toMatchObject({ manager: 5, cashier: 10, main_stock: 3, sales: 20 });
        expect(Company.schema.path('settings.roleLimits.cashier')).toBeTruthy();
        expect(Company.schema.path('settings.roleLimits.cashier').options.min).toBe(0);
        expect(User.schema.path('roles').options.enum.values).toContain('manager');
    });

    test('role limit error is stable for API clients', () => {
        expect(User.ROLE_LIMIT_ERROR).toBe('ROLE_LIMIT_REACHED');
    });
});
