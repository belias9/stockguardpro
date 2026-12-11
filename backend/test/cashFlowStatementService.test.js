const { buildCashFlowStatement } = require('../services/cashFlowStatementService');

describe('cash flow statement calculations', () => {
    const cashCodes = ['1000', '1010'];

    test('classifies direct operating and investing cash movements and reconciles balances', () => {
        const statement = buildCashFlowStatement({
            cashAccountCodes: cashCodes,
            openingCashBalance: 500,
            closingCashBalance: 600,
            entries: [
                { lines: [{ accountCode: '1000', debit: 100 }, { account: { code: '4000', type: 'income' }, accountCode: '4000', credit: 100 }] },
                { lines: [{ accountCode: '1200', debit: 40 }, { accountCode: '1000', credit: 40 }] },
                { lines: [{ accountCode: '1000', debit: 40 }, { account: { code: '4100', type: 'income' }, accountCode: '4100', credit: 40 }] }
            ]
        });
        expect(statement.categories.operating.net).toBe(140);
        expect(statement.categories.investing.net).toBe(-40);
        expect(statement.categories.investing.outflow).toBe(40);
        expect(statement.netCashChange).toBe(100);
        expect(statement.reconciliationDifference).toBe(0);
    });

    test('keeps custom accounts without a classification visible as unclassified', () => {
        const statement = buildCashFlowStatement({
            cashAccountCodes: cashCodes,
            entries: [{ lines: [{ accountCode: '1000', debit: 25 }, { account: { code: 'X901', type: 'liability' }, accountCode: 'X901', credit: 25 }] }]
        });
        expect(statement.categories.unclassified.inflow).toBe(25);
        expect(statement.unclassifiedEntries).toBe(1);
        expect(statement.classifiedEntries).toBe(0);
    });

    test('does not report transfers between cash accounts as cash flow', () => {
        const statement = buildCashFlowStatement({
            cashAccountCodes: cashCodes,
            entries: [{ lines: [{ accountCode: '1000', debit: 75 }, { accountCode: '1010', credit: 75 }] }]
        });
        expect(statement.netCashChange).toBe(0);
        expect(statement.categories.operating.journalEntries).toBe(0);
        expect(statement.categories.unclassified.journalEntries).toBe(0);
    });
});
