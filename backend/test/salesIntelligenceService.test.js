jest.mock('../models/Receipt', () => ({ aggregate: jest.fn() }));
jest.mock('../models/AIReceiptInvestigation', () => ({ aggregate: jest.fn() }));
jest.mock('../models/JournalEntry', () => ({ collection: { name: 'journalentries' } }));

const Receipt = require('../models/Receipt');
const AIReceiptInvestigation = require('../models/AIReceiptInvestigation');
const { getSalesAnalysis } = require('../services/businessIntelligenceService');

describe('sales discount and return analysis', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        Receipt.aggregate
            .mockResolvedValueOnce([{ _id: 'cashier-1', name: 'Cashier A', receipts: 4, revenue: 800, discounts: 200 }])
            .mockResolvedValueOnce([{ _id: 'item-1', name: 'Rice', units: 4, revenue: 800, discounts: 200, discountRatePercent: 20 }])
            .mockResolvedValueOnce([{ _id: { status: 'refunded', paymentStatus: 'confirmed' }, count: 1, amount: 200, refundAmount: 200 }])
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([{ confirmedReceipts: 4, receiptsWithJournalEntry: 4, receiptsMissingJournalEntry: 0, missingReceiptIds: [] }])
            .mockResolvedValueOnce([{ _id: 'cashier-1', name: 'Cashier A', refundedReceipts: 1, refundAmount: 200, refundedItems: 2 }]);
        AIReceiptInvestigation.aggregate.mockResolvedValue([]);
    });

    test('reports pre-discount rates, review candidates and refund outcomes by cashier', async () => {
        const result = await getSalesAnalysis({ user: { company: 'company-1', role: 'employer' }, branch: 'branch-1' }, 30);
        expect(result.discountRatePercent).toBe(20);
        expect(result.byCashier[0]).toMatchObject({ discountRatePercent: 20, confirmedFaultyReceipts: 0 });
        expect(result.byProduct[0]).toMatchObject({ discounts: 200, discountRatePercent: 20 });
        expect(result.discountAnalysis).toMatchObject({ reviewThresholdPercent: 20, cashiersAtOrAboveReviewThreshold: [{ employee: 'Cashier A', receipts: 4, discountRatePercent: 20, discountAmount: 200 }] });
        expect(result.refundAmount).toBe(200);
        expect(result.refundsByCashier).toEqual([{ _id: 'cashier-1', name: 'Cashier A', refundedReceipts: 1, refundAmount: 200, refundedItems: 2 }]);
        expect(Receipt.aggregate.mock.calls[5][0][1].$group._id).toMatchObject({ transactionId: '$paymentDetails.transactionId', paymentMethod: '$paymentMethod', mobileMoneyProvider: '$paymentDetails.mobileMoneyProvider' });
        expect(Receipt.aggregate.mock.calls[7][0][0].$match).toMatchObject({ company: 'company-1', branch: 'branch-1', status: 'refunded' });
        expect(result.discountAnalysis.note).toMatch(/not a policy breach/);
    });
});
