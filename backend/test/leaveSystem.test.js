const LeaveRequest = require('../models/LeaveRequest');
const { parseDateOnly, countWorkDays } = require('../services/leaveService');

describe('leave and late-permission boundaries', () => {
    test('counts configured working days and half-days', () => {
        const start = parseDateOnly('2026-11-16');
        const end = parseDateOnly('2026-11-20');
        expect(countWorkDays(start, end, ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'], 'full_day')).toBe(5);
        expect(countWorkDays(start, start, ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'], 'half_day')).toBe(0.5);
    });

    test('rejects invalid calendar dates', () => {
        expect(() => parseDateOnly('2026-02-30')).toThrow('valid date');
    });

    test('supports leave and late permission status boundaries', () => {
        expect(LeaveRequest.schema.path('requestType').enumValues).toEqual(['leave', 'late_permission']);
        expect(LeaveRequest.schema.path('status').enumValues).toEqual(['pending', 'approved', 'denied', 'cancelled']);
        expect(LeaveRequest.schema.path('duration').enumValues).toEqual(['full_day', 'half_day']);
    });
});
