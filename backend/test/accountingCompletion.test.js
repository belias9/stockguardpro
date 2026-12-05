const mongoose = require('mongoose');
const { assertBalanced, buildPeriodClosingLines } = require('../services/ledgerService');
const AccountingConfig = require('../models/AccountingConfig');
const BankAccount = require('../models/BankAccount');
const SubledgerEntry = require('../models/SubledgerEntry');
const subledgerService = require('../services/subledgerService');

describe('accounting completion controls', () => {
    test('period close transfers profit to retained earnings and removes zero lines', () => {
        const result = buildPeriodClosingLines([
            { account: { code: '4000', type: 'income' }, debit: 0, credit: 1250 },
            { account: { code: '5000', type: 'expense' }, debit: 400, credit: 0 },
            { account: { code: '4100', type: 'income' }, debit: 0, credit: 0 }
        ], 'FY 2026');
        expect(result).toMatchObject({ income: 1250, expenses: 400, netIncome: 850 });
        expect(result.lines).toEqual([
            expect.objectContaining({ accountCode: '4000', debit: 1250, credit: 0 }),
            expect.objectContaining({ accountCode: '5000', debit: 0, credit: 400 }),
            expect.objectContaining({ accountCode: '3900', debit: 0, credit: 850 })
        ]);
        expect(assertBalanced(result.lines)).toEqual({ totalDebit: 1250, totalCredit: 1250 });
    });

    test('period close transfers a loss as a debit to retained earnings', () => {
        const result = buildPeriodClosingLines([{ account: { code: '5000', type: 'expense' }, debit: 900, credit: 0 }], 'FY 2026');
        expect(result.netIncome).toBe(-900);
        expect(result.lines.at(-1)).toEqual(expect.objectContaining({ accountCode: '3900', debit: 900, credit: 0 }));
        expect(assertBalanced(result.lines)).toEqual({ totalDebit: 900, totalCredit: 900 });
    });

    test('accounting configuration validates tax rates and fiscal-year settings', async () => {
        const config = new AccountingConfig({ company: new mongoose.Types.ObjectId(), baseCurrency: 'XAF', reportingCurrencies: ['XAF', 'USD'], fiscalYearStartMonth: 1, taxRates: [{ code: 'VAT', name: 'Value added tax', rate: 19.25, accountCode: '2100' }] });
        await expect(config.validate()).resolves.toBeUndefined();
    });

    test('bank account requires a linked ledger account and branch', async () => {
        const account = new BankAccount({ company: new mongoose.Types.ObjectId(), branch: new mongoose.Types.ObjectId(), name: 'Main bank', ledgerAccount: new mongoose.Types.ObjectId(), ledgerAccountCode: '1010', currency: 'XAF', createdBy: new mongoose.Types.ObjectId() });
        await expect(account.validate()).resolves.toBeUndefined();
    });

    test('subledger validates currency conversion and produces aging buckets', async () => {
        const entry = new SubledgerEntry({ company: new mongoose.Types.ObjectId(), branch: new mongoose.Types.ObjectId(), partyType: 'supplier', supplierName: 'Supplier A', date: new Date(), dueDate: new Date(Date.now() - 40 * 86400000), description: 'Invoice', currency: 'USD', exchangeRate: 600, originalAmount: 10, baseAmount: 6000, debit: 0, credit: 6000, createdBy: new mongoose.Types.ObjectId() });
        await expect(entry.validate()).resolves.toBeUndefined();
        expect(subledgerService.agingBucket(45)).toBe('31_60');
        expect(subledgerService.calculateRevaluation([{ partyKey: 'supplier-a', partyName: 'Supplier A', currency: 'USD', debit: 0, credit: 10, baseBalance: -6000 }], 650)).toEqual([expect.objectContaining({ adjustment: -500 })]);
    });
});
