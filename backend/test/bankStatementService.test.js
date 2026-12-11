const { parseStatementCsv, parseAmount, matchStatementLine } = require('../services/bankStatementService');

describe('bank statement CSV processing', () => {
    test('parses quoted comma-separated rows and stable signed amounts', () => {
        const lines = parseStatementCsv('Date,Description,Reference,Amount\n2026-12-01,"Shop, branch 1",R-100,"1,250.50"\n2026-12-02,Refund,R-101,"(12.00)"');
        expect(lines).toMatchObject([
            { date: new Date('2026-12-01T00:00:00.000Z'), description: 'Shop, branch 1', reference: 'R-100', amount: 1250.5 },
            { date: new Date('2026-12-02T00:00:00.000Z'), reference: 'R-101', amount: -12 }
        ]);
    });

    test('parses European semicolon CSV with debit and credit columns', () => {
        const lines = parseStatementCsv('Date;Description;Debit;Credit\n02/12/2026;Cash deposit;0,00;1.250,50\n03/12/2026;Supplier payment;75,25;0,00');
        expect(lines.map(line => line.amount)).toEqual([1250.5, -75.25]);
        expect(lines[0].date.toISOString()).toBe('2026-12-02T00:00:00.000Z');
    });

    test('rejects malformed rows and oversized input instead of silently dropping lines', () => {
        expect(() => parseStatementCsv('Date,Amount\nnot-a-date,10')).toThrow('CSV row 2 has an invalid date or amount');
        expect(() => parseStatementCsv('Date,Amount\n2026-12-01,10', { maxRows: 0 })).toThrow('cannot exceed 0 statement lines');
        expect(parseAmount('1.234,56')).toBe(1234.56);
    });

    test('matches a posted journal once and requires amount and optional reference agreement', () => {
        const account = 'bank-ledger-id'; const used = new Set();
        const entries = [
            { _id: 'entry-1', reference: 'R-1', lines: [{ account, debit: 100, credit: 0 }] },
            { _id: 'entry-2', reference: 'R-2', lines: [{ account, debit: 0, credit: 25 }] }
        ];
        expect(matchStatementLine({ amount: 100, reference: 'R-1', bankLedgerAccount: account }, entries, used)).toBe('entry-1');
        expect(matchStatementLine({ amount: 100, reference: 'R-1', bankLedgerAccount: account }, entries, used)).toBeNull();
        expect(matchStatementLine({ amount: -25, reference: '', bankLedgerAccount: account }, entries, used)).toBe('entry-2');
    });
});
