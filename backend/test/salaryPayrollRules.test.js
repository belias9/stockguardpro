const Salary = require('../models/Salary');

describe('salary total calculations', () => {
    test('only approved advances reduce calculated take-home pay', () => {
        const salary = new Salary({
            earnings: { basePay: 1000, overtimePay: 100, bonus: 50, allowances: 20, commission: 30 },
            bonusApproval: { status: 'approved' },
            deductions: [{ type: 'tax', amount: 100 }],
            advances: [
                { amount: 200, date: new Date(), status: 'pending' },
                { amount: 150, date: new Date(), status: 'approved' },
                { amount: 75, date: new Date(), status: 'rejected' }
            ]
        });
        salary.recalculateTotals();
        expect(salary.earnings.totalEarnings).toBe(1200);
        expect(salary.totalDeductions).toBe(100);
        expect(salary.totalAdvances).toBe(150);
        expect(salary.netSalary).toBe(950);
    });

    test('pending bonus is excluded until employer approval', () => {
        const salary = new Salary({ earnings: { basePay: 500, bonus: 100 }, bonusApproval: { status: 'pending' }, deductions: [], advances: [] });
        salary.recalculateTotals();
        expect(salary.earnings.totalEarnings).toBe(500);
        expect(salary.netSalary).toBe(500);
    });
});
