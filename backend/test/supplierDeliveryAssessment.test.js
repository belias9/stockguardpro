const { buildDeliveryAssessment } = require('../services/preRecordService');

describe('supplier delivery evidence', () => {
    test('classifies delivery against a scheduled date and records explicit quality evidence', () => {
        expect(buildDeliveryAssessment({ expectedDeliveryDate: '2026-12-08T12:00:00Z', deliveredAt: '2026-12-08T10:00:00Z', quality: 'acceptable', notes: 'Items checked' })).toEqual({ deliveredAt: new Date('2026-12-08T10:00:00Z'), deliveryStatus: 'delivered', deliveryQuality: 'acceptable', deliveryQualityNotes: 'Items checked' });
        expect(buildDeliveryAssessment({ expectedDeliveryDate: '2026-12-07T00:00:00Z', deliveredAt: '2026-12-08T00:00:00Z', quality: 'issues', notes: 'Two cartons damaged' }).deliveryStatus).toBe('late');
    });

    test('does not invent an on-time result when no expected date was recorded', () => {
        expect(buildDeliveryAssessment({ deliveredAt: '2026-12-08T00:00:00Z' })).toMatchObject({ deliveryStatus: 'delivered', deliveryQuality: 'unknown' });
    });

    test('rejects invalid quality values, dates, and excessive notes', () => {
        expect(() => buildDeliveryAssessment({ quality: 'excellent' })).toThrow('Delivery quality must be unknown, acceptable, or issues');
        expect(() => buildDeliveryAssessment({ expectedDeliveryDate: 'invalid' })).toThrow('Delivery dates are invalid');
        expect(() => buildDeliveryAssessment({ notes: 'x'.repeat(1001) })).toThrow('cannot exceed 1,000 characters');
    });
});
