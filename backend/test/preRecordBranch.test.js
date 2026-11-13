const { resolvePurchaseBranch } = require('../services/preRecordService');

describe('purchase destination branch', () => {
    test('uses the selected warehouse branch for an employer without a personal branch', () => {
        expect(resolvePurchaseBranch({ role: 'employer', branch: null }, { branch: 'branch-warehouse' })).toBe('branch-warehouse');
    });

    test('keeps employee purchases inside the assigned branch', () => {
        expect(resolvePurchaseBranch({ role: 'employee', branch: 'branch-a' }, { branch: 'branch-a' })).toBe('branch-a');
        expect(() => resolvePurchaseBranch({ role: 'employee', branch: 'branch-a' }, { branch: 'branch-b' }))
            .toThrow('You can only record purchases for a warehouse in your assigned branch');
    });

    test('returns a clear error when the employee or warehouse has no branch', () => {
        expect(() => resolvePurchaseBranch({ role: 'employee' }, { branch: 'branch-a' }))
            .toThrow('Your employee account must be assigned to a branch before recording purchases');
        expect(() => resolvePurchaseBranch({ role: 'employer' }, {}))
            .toThrow('The selected warehouse is not assigned to a branch');
    });
});
