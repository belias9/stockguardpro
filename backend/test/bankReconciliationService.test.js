jest.mock('../models/BankAccount', () => ({ findOne: jest.fn() }));
jest.mock('../models/BankReconciliation', () => ({ findOneAndUpdate: jest.fn() }));
jest.mock('../models/JournalEntry', () => ({ find: jest.fn(), updateMany: jest.fn() }));

const BankAccount = require('../models/BankAccount');
const BankReconciliation = require('../models/BankReconciliation');
const JournalEntry = require('../models/JournalEntry');
const { reconcileBankStatement } = require('../services/ledgerService');

describe('bank reconciliation persistence and matching controls', () => {
    const account = { _id: 'bank-1', ledgerAccount: 'ledger-bank-1' };
    const dates = { statementStart: new Date('2026-12-01T00:00:00Z'), statementEnd: new Date('2026-12-31T23:59:59Z') };
    const journal = { _id: 'entry-1', entryDate: new Date('2026-12-03T00:00:00Z'), reference: 'R-1', lines: [{ account: 'ledger-bank-1', debit: 100, credit: 0 }] };

    beforeEach(() => {
        jest.clearAllMocks();
        BankAccount.findOne.mockResolvedValue(account);
        JournalEntry.find.mockReturnValue({ select: jest.fn().mockResolvedValue([journal]) });
        BankReconciliation.findOneAndUpdate.mockImplementation((filter, update) => Promise.resolve({ _id: 'recon-1', ...filter, ...update.$set }));
    });

    test('persists imported lines and reconciles only when line and ledger totals agree', async () => {
        const result = await reconcileBankStatement({ company: 'company-1', bankAccountId: account._id, ...dates, openingBalance: 1000, closingBalance: 1100, statementLines: [{ date: new Date('2026-12-03T00:00:00Z'), amount: 100, reference: 'R-1', matchedJournalEntry: 'entry-1' }], userId: 'manager-1' });
        expect(result).toMatchObject({ status: 'reconciled', difference: 0, statementDifference: 0, statementMovement: 100, unmatchedStatementLines: 0 });
        expect(BankReconciliation.findOneAndUpdate.mock.calls[0][1].$set.statementLines).toHaveLength(1);
        expect(JournalEntry.updateMany).toHaveBeenCalledWith({ _id: { $in: ['entry-1'] }, company: 'company-1' }, expect.objectContaining({ $set: expect.objectContaining({ reconciliation: 'recon-1' }) }));
    });

    test('keeps a draft when statement lines remain unmatched even if balance totals tie', async () => {
        const result = await reconcileBankStatement({ company: 'company-1', bankAccountId: account._id, ...dates, openingBalance: 1000, closingBalance: 1100, journalEntryIds: ['entry-1'], statementLines: [{ date: new Date('2026-12-03T00:00:00Z'), amount: 100, matchedJournalEntry: null }], userId: 'manager-1' });
        expect(result).toMatchObject({ status: 'draft', difference: 0, statementDifference: 0, unmatchedStatementLines: 1 });
        expect(JournalEntry.updateMany).not.toHaveBeenCalled();
    });

    test('allows an explicitly reviewed manual reference match when amount and date still agree', async () => {
        const result = await reconcileBankStatement({ company: 'company-1', bankAccountId: account._id, ...dates, openingBalance: 1000, closingBalance: 1100, statementLines: [{ date: new Date('2026-12-03T00:00:00Z'), amount: 100, reference: 'BANK-REF', matchedJournalEntry: 'entry-1', matchMethod: 'manual' }], userId: 'manager-1' });
        expect(result.status).toBe('reconciled');
        expect(BankReconciliation.findOneAndUpdate.mock.calls[0][1].$set.statementLines[0].matchMethod).toBe('manual');
    });

    test('rejects a client-supplied match whose bank movement differs from the statement line', async () => {
        await expect(reconcileBankStatement({ company: 'company-1', bankAccountId: account._id, ...dates, openingBalance: 1000, closingBalance: 1100, statementLines: [{ date: new Date('2026-12-03T00:00:00Z'), amount: 99, matchedJournalEntry: 'entry-1' }], userId: 'manager-1' })).rejects.toMatchObject({ status: 400, message: 'A matched journal amount does not agree with its statement line' });
        expect(BankReconciliation.findOneAndUpdate).not.toHaveBeenCalled();
    });
});
