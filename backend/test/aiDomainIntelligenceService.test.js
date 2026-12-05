jest.mock('../models/User', () => ({ find: jest.fn() }));
jest.mock('../models/Attendance', () => ({ aggregate: jest.fn() }));
jest.mock('../models/Customer', () => ({ countDocuments: jest.fn() }));
jest.mock('../models/Receipt', () => ({ aggregate: jest.fn() }));
jest.mock('../models/PreRecord', () => ({ aggregate: jest.fn() }));
jest.mock('../models/company', () => ({ findById: jest.fn() }));
jest.mock('../services/businessIntelligenceService', () => ({ scopeFor: jest.fn(() => ({ company: 'company-1', branch: 'branch-1' })) }));

const User = require('../models/User');
const Attendance = require('../models/Attendance');
const Company = require('../models/company');
const PreRecord = require('../models/PreRecord');
const { workforce, suppliers } = require('../services/aiDomainIntelligenceService');

describe('AI workforce and supplier intelligence', () => {
    beforeEach(() => jest.clearAllMocks());

    test('estimates attendance deductions from configured policy without changing payroll', async () => {
        User.find.mockImplementation(() => ({
            select: jest.fn(fields => ({
                lean: jest.fn().mockResolvedValue(fields.includes('baseSalary')
                    ? [{ _id: 'employee-1', firstName: 'A', lastName: 'Worker', baseSalary: 300000 }]
                    : [{ _id: 'employee-1', createdAt: new Date(Date.now() - 86400000) }])
            }))
        }));
        const settings = {
            workingDays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'], timezone: 'UTC',
            autoDeductAbsence: true, absenceDeductionMode: 'fixed', absenceDeductionAmount: 1000,
            autoDeductLate: true, lateDeductionMode: 'fixed', lateDeductionAmount: 500, lateGraceMinutes: 15
        };
        Company.findById.mockReturnValue({ select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue({ settings }) }) });
        Attendance.aggregate
            .mockResolvedValueOnce([{ _id: 'employee-1', days: 2, late: 1, absent: 1, lateMinutes: 120 }])
            .mockResolvedValueOnce([{ _id: 'employee-1', absentDays: 1, lateMinutes: 120 }]);

        const result = await workforce({ user: { company: 'company-1', role: 'employer' }, branch: 'branch-1' }, 30);
        expect(result.salaryRecommendations.recommendations[0]).toMatchObject({
            employeeId: 'employee-1', recordedAbsenceDays: 1, recordedLateMinutes: 120,
            recommendedAbsenceDeduction: 1000, recommendedLateDeduction: 875, recommendedTotal: 1875
        });
        expect(result.salaryRecommendations.note).toMatch(/do not change payroll/);
        expect(result.missingRecords).toBeGreaterThanOrEqual(0);
        expect(User.find).toHaveBeenCalledTimes(2);
    });

    test('supplier price comparisons use confirmed purchases and same supplier/item identity', async () => {
        PreRecord.aggregate
            .mockResolvedValueOnce([{ _id: 'Supplier A', purchases: 3, spend: 900, pending: 1 }])
            .mockResolvedValueOnce([{ supplier: 'Supplier A', itemCode: 'RICE01', firstUnitCost: 100, latestUnitCost: 120, changeAmount: 20, changePercent: 20, observations: 2 }]);
        const result = await suppliers({ user: { company: 'company-1', role: 'employer' }, branch: null }, 180);
        expect(result.confirmedItemPriceChanges[0]).toMatchObject({ itemCode: 'RICE01', changePercent: 20 });
        expect(result.recommendations).toEqual(expect.arrayContaining([
            'Review pending purchase confirmations before treating stock as received.',
            'Review confirmed supplier price increases for comparable item codes before the next purchase.'
        ]));
        expect(PreRecord.aggregate.mock.calls[1][0]).toEqual(expect.arrayContaining([
            expect.objectContaining({ $match: expect.objectContaining({ status: 'confirmed' }) })
        ]));
    });
});
