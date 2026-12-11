jest.mock('../models/Receipt', () => ({ find: jest.fn() }));
jest.mock('../models/AIReceiptInvestigation', () => ({ findOneAndUpdate: jest.fn() }));
jest.mock('../models/JournalEntry', () => ({ distinct: jest.fn() }));
jest.mock('../services/businessIntelligenceService', () => ({ scopeFor: jest.fn(() => ({ company: 'company-1' })) }));

const Receipt = require('../models/Receipt');
const AIReceiptInvestigation = require('../models/AIReceiptInvestigation');
const JournalEntry = require('../models/JournalEntry');
const { scan } = require('../services/receiptInvestigationService');

function makeReceipt(index, overrides = {}) {
    const amount = index === 19 ? 1000 : 100;
    return {
        _id: `receipt-${index}`, receiptId: `RCP${index}`, branch: 'branch-1',
        paymentDetails: {}, soldBy: 'user-1', soldByName: 'Cashier',
        createdAt: new Date('2026-11-20T12:00:00Z'),
        items: [{ quantity: amount / 10, unitPrice: 10, discount: 0, tax: 0 }],
        subtotal: amount, totalDiscount: 0, totalTax: 0, totalAmount: amount,
        ...overrides
    };
}

describe('receipt investigation scanning', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        const receipts = Array.from({ length: 20 }, (_, index) => makeReceipt(index));
        Receipt.find.mockReturnValue({
            select: jest.fn().mockReturnThis(), sort: jest.fn().mockReturnThis(),
            limit: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue(receipts)
        });
        AIReceiptInvestigation.findOneAndUpdate.mockImplementation((filter, update) => ({ lean: jest.fn().mockResolvedValue({ ...filter, ...update.$setOnInsert, faultStatus: 'unconfirmed' }) }));
    });

    test('flags arithmetic mismatches and large amounts as review candidates only', async () => {
        const receipts = Array.from({ length: 20 }, (_, index) => makeReceipt(index));
        receipts[0] = makeReceipt(0, { totalAmount: 125 });
        Receipt.find.mockReturnValue({
            select: jest.fn().mockReturnThis(), sort: jest.fn().mockReturnThis(),
            limit: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue(receipts)
        });
        const result = await scan({ user: { company: 'company-1', role: 'employer' } }, 30);
        expect(result.scanned).toBe(20);
        expect(result.candidates.map(row => row.reportedIssue)).toEqual(expect.arrayContaining([
            'Receipt totals do not reconcile with item lines', 'Receipt amount is unusually high'
        ]));
        expect(result.candidates.every(row => row.faultStatus === 'unconfirmed')).toBe(true);
        expect(AIReceiptInvestigation.findOneAndUpdate).toHaveBeenCalledWith(
            expect.any(Object), expect.objectContaining({ $setOnInsert: expect.objectContaining({ reportedIssue: expect.any(String) }) }),
            expect.objectContaining({ upsert: true })
        );
    });

    test('does not flag an amount outlier from a small sample or alter receipt records', async () => {
        const receipts = [makeReceipt(0, { items: [{ quantity: 500, unitPrice: 10, discount: 0, tax: 0 }], subtotal: 5000, totalAmount: 5000 })];
        Receipt.find.mockReturnValue({
            select: jest.fn().mockReturnThis(), sort: jest.fn().mockReturnThis(),
            limit: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue(receipts)
        });
        const result = await scan({ user: { company: 'company-1', role: 'employer' } }, 30);
        expect(result.candidates).toHaveLength(0);
        expect(AIReceiptInvestigation.findOneAndUpdate).not.toHaveBeenCalled();
    });

    test('reconciles inclusive tax without double counting it in the total', async () => {
        const receipts = Array.from({ length: 20 }, (_, index) => makeReceipt(index));
        receipts[0] = makeReceipt(0, {
            items: [{ quantity: 11.9, unitPrice: 10, discount: 0, tax: 19, taxInclusive: true }],
            subtotal: 119, totalTax: 19, totalAmount: 119
        });
        Receipt.find.mockReturnValue({ select: jest.fn().mockReturnThis(), sort: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue(receipts) });
        const result = await scan({ user: { company: 'company-1', role: 'employer' } }, 30);
        expect(result.candidates.some(row => row.receipt.receiptId === 'RCP0' && row.reportedIssue === 'Receipt totals do not reconcile with item lines')).toBe(false);
    });

    test('only treats repeated transaction ids with matching payment context as duplicate candidates', async () => {
        const receipts = Array.from({ length: 20 }, (_, index) => makeReceipt(index));
        receipts[0] = makeReceipt(0, { paymentMethod: 'mobile_money', paymentDetails: { transactionId: 'TX-1', mobileMoneyProvider: 'Provider A' } });
        receipts[1] = makeReceipt(1, { paymentMethod: 'mobile_money', paymentDetails: { transactionId: 'TX-1', mobileMoneyProvider: 'Provider A' } });
        receipts[2] = makeReceipt(2, { paymentMethod: 'mobile_money', paymentDetails: { transactionId: 'TX-1', mobileMoneyProvider: 'Provider B' } });
        Receipt.find.mockReturnValue({ select: jest.fn().mockReturnThis(), sort: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue(receipts) });
        const result = await scan({ user: { company: 'company-1', role: 'employer' } }, 30);
        const duplicates = result.candidates.filter(row => row.reportedIssue === 'Duplicate transaction identifier');
        expect(duplicates).toHaveLength(2);
        expect(duplicates.every(row => row.reason.includes('mobile_money/Provider A'))).toBe(true);
    });

    test('reconciles missing external payment references and confirmed receipts without posted journals', async () => {
        const card = makeReceipt(0, { _id: 'receipt-card', paymentMethod: 'card', paymentDetails: {}, paymentStatus: 'confirmed' });
        const cash = makeReceipt(1, { _id: 'receipt-cash', paymentMethod: 'cash', paymentStatus: 'confirmed' });
        Receipt.find.mockReturnValue({ select: jest.fn().mockReturnThis(), sort: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue([card, cash]) });
        JournalEntry.distinct.mockResolvedValue(['receipt-cash']);
        const result = await scan({ user: { company: 'company-1', role: 'employer' } }, 30);
        expect(JournalEntry.distinct).toHaveBeenCalledWith('sourceReceipt', expect.objectContaining({ company: 'company-1', status: 'posted', sourceReceipt: { $in: ['receipt-card', 'receipt-cash'] } }));
        expect(result.reconciliation).toEqual({ missingExternalPaymentReferences: 1, confirmedReceiptsWithoutPostedLedgerEntry: 1, matchedPostedReceiptEntries: 1 });
        expect(result.candidates.map(row => row.reportedIssue)).toEqual(expect.arrayContaining(['External payment reference missing', 'Confirmed receipt has no posted ledger entry']));
        expect(result.candidates.every(row => row.faultStatus === 'unconfirmed')).toBe(true);
    });
});
