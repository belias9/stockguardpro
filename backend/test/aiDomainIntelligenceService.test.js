jest.mock('../models/User', () => ({ find: jest.fn() }));
jest.mock('../models/Attendance', () => ({ aggregate: jest.fn() }));
jest.mock('../models/Customer', () => ({ countDocuments: jest.fn() }));
jest.mock('../models/Receipt', () => ({ aggregate: jest.fn() }));
jest.mock('../models/PreRecord', () => ({ aggregate: jest.fn() }));
jest.mock('../models/company', () => ({ findById: jest.fn() }));
jest.mock('../models/EmployeeSchedule', () => ({ find: jest.fn() }));
jest.mock('../models/WorkforceTask', () => ({ find: jest.fn() }));
jest.mock('../models/Salary', () => ({ find: jest.fn() }));
jest.mock('../services/businessIntelligenceService', () => ({ scopeFor: jest.fn(() => ({ company: 'company-1', branch: 'branch-1' })) }));

const User = require('../models/User');
const Attendance = require('../models/Attendance');
const Company = require('../models/company');
const PreRecord = require('../models/PreRecord');
const Customer = require('../models/Customer');
const Receipt = require('../models/Receipt');
const EmployeeSchedule = require('../models/EmployeeSchedule');
const WorkforceTask = require('../models/WorkforceTask');
const Salary = require('../models/Salary');
const { workforce, attendanceSalaryRecommendations, suppliers, customers, workloadAnalysis, payrollWorkforce, calculateScheduledCapacityHours, calculateWeeklyScheduleHours } = require('../services/aiDomainIntelligenceService');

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

    test('includes early-departure deductions only when the employer explicitly enables that policy', async () => {
        User.find.mockReturnValue({ select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue([{ _id: 'employee-1', firstName: 'A', lastName: 'Worker', baseSalary: 22000 }]) }) });
        Attendance.aggregate.mockResolvedValue([{ _id: 'employee-1', absentDays: 0, lateMinutes: 0, earlyDepartureMinutes: 120 }]);
        const policy = { workingDays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'], autoDeductEarlyDeparture: true, earlyDepartureDeductionMode: 'percentage', earlyDepartureDeductionRate: 0.5, earlyDepartureGraceMinutes: 30 };
        const result = await attendanceSalaryRecommendations({ user: { company: 'company-1', role: 'employer' } }, { settings: policy }, { company: 'company-1' });
        expect(result.recommendations[0]).toMatchObject({ recordedEarlyDepartureMinutes: 120, recommendedEarlyDepartureDeduction: 750, recommendedTotal: 750 });
        expect(result.note).toMatch(/do not change payroll/);
    });

    test('supplier price comparisons use confirmed purchases and same supplier/item identity', async () => {
        PreRecord.aggregate
            .mockResolvedValueOnce([{ _id: 'Supplier A', purchases: 3, spend: 900, pending: 1 }])
            .mockResolvedValueOnce([{ supplier: 'Supplier A', itemCode: 'RICE01', firstUnitCost: 100, latestUnitCost: 120, changeAmount: 20, changePercent: 20, observations: 2 }])
            .mockResolvedValueOnce([{ supplier: 'Supplier A', dueDeliveries: 2, observedDeliveries: 2, onTimeDeliveries: 1, lateDeliveries: 1, overdueUnconfirmed: 0, onTimeRatePercent: 50, qualityAssessments: 5, qualityIssueDeliveries: 1, qualityIssueRatePercent: 20, averageDeliveryDays: 8 }]);
        const result = await suppliers({ user: { company: 'company-1', role: 'employer' }, branch: null }, 180);
        expect(result.confirmedItemPriceChanges[0]).toMatchObject({ itemCode: 'RICE01', changePercent: 20 });
        expect(result.deliveryReliability[0]).toMatchObject({ dueDeliveries: 2, observedDeliveries: 2, onTimeRatePercent: 50, lateDeliveries: 1 });
        expect(result.supplierScores[0]).toMatchObject({ score: 38.33, evidenceCoverage: 3, qualityAssessmentCoverage: 5, components: { deliveryScore: 50, priceStabilityScore: 0, pendingReliabilityScore: 66.67, qualityScore: 80 } });
        expect(result.recommendations).toEqual(expect.arrayContaining([
            'Review pending purchase confirmations before treating stock as received.',
            'Review confirmed supplier price increases for comparable item codes before the next purchase.'
        ]));
        expect(PreRecord.aggregate.mock.calls[1][0]).toEqual(expect.arrayContaining([
            expect.objectContaining({ $match: expect.objectContaining({ status: 'confirmed' }) })
        ]));
    });

    test('customer lifetime value uses all linked receipt history and labels window cohorts', async () => {
        const firstPurchaseThisMonth = new Date();
        firstPurchaseThisMonth.setDate(1);
        Customer.countDocuments
            .mockResolvedValueOnce(10)
            .mockResolvedValueOnce(3)
            .mockResolvedValueOnce(4)
            .mockResolvedValueOnce(5);
        const lifetimeRows = Array.from({ length: 5 }, (_, index) => ({ _id: `customer-${index}`, orders: index < 2 ? 2 : 1, lifetimeSpend: 1000, firstOrderAt: firstPurchaseThisMonth, lastOrderAt: new Date(), activityMonths: [new Date().toISOString().slice(0, 7)] }));
        lifetimeRows[4].lastOrderAt = new Date(Date.now() - 120 * 86400000);
        Receipt.aggregate
            .mockResolvedValueOnce([{ _id: 'customer-1', orders: 2, spent: 800 }])
            .mockResolvedValueOnce(lifetimeRows);

        const result = await customers({ user: { company: 'company-1', role: 'employer' }, branch: 'branch-1' }, 90);
        expect(result).toMatchObject({ totalCustomers: 10, activeCustomers: 3, inactiveCustomers: 4, lapsedCustomers: 5, customerLifetimeValue: 1000, lifetimeCustomerCoverage: 5 });
        expect(result.segments.lifetimeRepeatCustomers).toBe(2);
        expect(result.cohortBasis).toMatch(/selected reporting window/);
        expect(result.cohorts[0].retentionPercentByMonth[1]).toBeNull();
        expect(Receipt.aggregate.mock.calls[1][0][0].$match).not.toHaveProperty('createdAt');
        expect(Receipt.aggregate.mock.calls[0][0][1].$group.spent.$sum).toHaveProperty('$max');
        expect(Receipt.aggregate.mock.calls[1][0][1].$group.lifetimeSpend.$sum).toHaveProperty('$max');
        expect(result.lifecycleSegments).toMatchObject({ recent_repeat: 2, recent_one_time: 2, lapsed: 1, high_value: 5, purchaseHistoryCoverage: 5 });
    });

    test('workload evidence is company and branch scoped and reports recorded task completion', async () => {
        Company.findById.mockReturnValue({ select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue({ settings: { timezone: 'UTC' } }) }) });
        User.find.mockReturnValue({
            select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue([
                { _id: 'employee-1', firstName: 'A', lastName: 'Worker' }
            ]) })
        });
        EmployeeSchedule.find.mockReturnValue({ lean: jest.fn().mockResolvedValue([
            { employee: 'employee-1', weekday: new Date().getUTCDay(), startTime: '09:00', endTime: '17:00' }
        ]) });
        WorkforceTask.find
            .mockReturnValueOnce({ lean: jest.fn().mockResolvedValue([
                { assignee: 'employee-1', estimatedHours: 6 }
            ]) })
            .mockReturnValueOnce({
                select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue([
                    { assignee: 'employee-1', estimatedHours: 4, actualHours: 5, completedAt: new Date(), dueAt: new Date(Date.now() + 86400000) }
                ]) })
            });

        const result = await workloadAnalysis({ user: { company: 'company-1', role: 'employer' }, branch: 'branch-1' }, 30);
        expect(result).toMatchObject({ openTasks: 1, completedTasksInPriorWindow: 1, completionOnTimeRatePercent: 100, completedEstimatedHours: 4, completedActualHours: 5 });
        expect(result.employees[0]).toMatchObject({ scheduledWeeklyHours: 8, assignedTaskHours: 6, completedTasksInPriorWindow: 1 });
        expect(result.employees[0].scheduledHoursInWindow).toBeGreaterThanOrEqual(32);
        expect(result.employees[0].scheduledHoursInWindow).toBeLessThanOrEqual(40);
        expect(result.employees[0].utilizationPercent).toBe(Math.round(6 / result.employees[0].scheduledHoursInWindow * 10000) / 100);
        for (const [query] of EmployeeSchedule.find.mock.calls) expect(query).toMatchObject({ company: 'company-1', branch: 'branch-1' });
        for (const [query] of WorkforceTask.find.mock.calls) expect(query).toMatchObject({ company: 'company-1', branch: 'branch-1' });
        expect(result.note).toMatch(/not proof of productivity/);
    });

    test('scheduled capacity counts only active occurrences, clips the requested window, and merges overlapping duplicate shifts', () => {
        const start = new Date('2026-12-07T12:00:00.000Z'); const end = new Date('2026-12-14T12:00:00.000Z');
        const schedules = [
            { employee: 'e1', weekday: 1, startTime: '09:00', endTime: '17:00' },
            { employee: 'e1', weekday: 1, startTime: '12:00', endTime: '18:00' },
            { employee: 'e1', weekday: 1, startTime: '09:00', endTime: '17:00', activeUntil: new Date('2026-12-07T00:00:00.000Z') }
        ];
        expect(calculateScheduledCapacityHours(schedules, start, end, 'UTC').get('e1')).toBe(6);
        expect(calculateWeeklyScheduleHours(schedules, start, 'UTC').get('e1')).toBe(9);
    });

    test('payroll analysis separates approved and pending advances and reports configured statutory coverage', async () => {
        User.find.mockReturnValue({ select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue([
            { _id: 'employee-1', firstName: 'A', lastName: 'Worker', companyDebts: [{ status: 'active', remainingAmount: 500, monthlyDeduction: 100 }] }
        ]) }) });
        const salaryRow = {
            employee: 'employee-1', period: '2026-11', earnings: { basePay: 1000, bonus: 100, overtimePay: 50, allowances: 20, commission: 10 },
            bonusApproval: { status: 'pending' }, deductions: [{ type: 'tax', amount: 80 }, { type: 'loan', amount: 100 }],
            totalDeductions: 180, netSalary: 900, payment: { status: 'pending' },
            advances: [{ amount: 200, status: 'pending' }, { amount: 100, status: 'approved' }], attendanceSummary: { totalDays: 20, leaveDays: 2 }
        };
        Salary.find.mockReturnValue({ select: jest.fn().mockReturnThis(), sort: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue([salaryRow]) });
        const holiday = new Date();
        Company.findById.mockReturnValue({ select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue({ settings: { holidays: [{ date: holiday }], payrollRules: { taxEnabled: true, taxRate: 0.08, pensionEnabled: true, pensionEmployeeRate: 0.05 } } }) }) });

        const result = await payrollWorkforce({ user: { company: 'company-1', role: 'employer' }, branch: 'branch-1' }, 3);
        expect(result.employees[0]).toMatchObject({
            bonuses: 0, pendingBonuses: 1, approvedAdvances: 100, pendingAdvances: 200,
            deductionsByType: { tax: 80, loan: 100 }, leaveDays: 2, activeDebtBalance: 500,
            statutoryDeductions: { tax: { configured: true, configuredRate: 0.08, recordedAmount: 80, coverage: 'recorded' }, pension: { configured: true, configuredRate: 0.05, recordedAmount: 0, coverage: 'enabled_without_recorded_deduction' }, insurance: { configured: false, configuredRate: null, recordedAmount: 0, coverage: 'not_enabled' } }
        });
        expect(result.configuredHolidayCountInPeriod).toBe(1);
        expect(result.totals).toMatchObject({ pendingAdvanceAmount: 200, approvedAdvanceAmount: 100, leaveDaysRecorded: 2 });
        expect(result.recommendations).toEqual(expect.arrayContaining([
            expect.objectContaining({ reason: expect.stringContaining('awaiting approval') }),
            expect.objectContaining({ reason: expect.stringContaining('no recorded deduction') })
        ]));
        expect(salaryRow.netSalary).toBe(900);
    });
});
