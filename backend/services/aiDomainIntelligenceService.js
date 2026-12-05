const User = require('../models/User');
const Attendance = require('../models/Attendance');
const Customer = require('../models/Customer');
const Receipt = require('../models/Receipt');
const PreRecord = require('../models/PreRecord');
const Company = require('../models/company');
const LeaveRequest = require('../models/LeaveRequest');
const Salary = require('../models/Salary');
const EmployeeSchedule = require('../models/EmployeeSchedule');
const WorkforceTask = require('../models/WorkforceTask');
const { scopeFor } = require('./businessIntelligenceService');

async function workforce(req, days = 30) {
    const base = scopeFor(req);
    const start = new Date(Date.now() - Math.min(Number(days) || 30, 365) * 86400000);
    const end = new Date();
    const employeeQuery = { company: req.user.company, role: 'employee', isActive: true, ...(base.branch ? { branch: base.branch } : {}) };
    const [staff, rows, company] = await Promise.all([
        User.find(employeeQuery).select('_id createdAt').lean(),
        Attendance.aggregate([
            { $match: { ...base, date: { $gte: start, $lt: end } } },
            { $group: { _id: '$employee', days: { $sum: 1 }, late: { $sum: { $cond: [{ $eq: ['$status', 'late'] }, 1, 0] } }, absent: { $sum: { $cond: [{ $eq: ['$status', 'absent'] }, 1, 0] } }, lateMinutes: { $sum: '$workingHours.lateMinutes' } } },
            { $sort: { late: -1, absent: -1 } }
        ]),
        Company.findById(req.user.company).select('settings').lean()
    ]);
    const workingDays = Array.isArray(company?.settings?.workingDays) ? company.settings.workingDays : [];
    let weekday;
    try { weekday = new Intl.DateTimeFormat('en-US', { timeZone: company?.settings?.timezone || 'UTC', weekday: 'long' }); }
    catch (_) { weekday = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long' }); }
    let expectedAttendanceRecords = 0;
    const holidayKeys = new Set((company?.settings?.holidays || []).map(holiday => new Date(holiday.date).toISOString().slice(0, 10)));
    for (const person of staff) {
        const cursor = new Date(Math.max(start.getTime(), new Date(person.createdAt || start).getTime()));
        cursor.setUTCHours(12, 0, 0, 0);
        while (cursor <= end) {
            if (workingDays.includes(weekday.format(cursor)) && !holidayKeys.has(cursor.toISOString().slice(0, 10))) expectedAttendanceRecords++;
            cursor.setUTCDate(cursor.getUTCDate() + 1);
        }
    }
    const attendanceRecords = rows.reduce((sum, row) => sum + row.days, 0);
    const repeatedLateness = rows.filter(row => row.late >= 3).length;
    const salaryRecommendations = await attendanceSalaryRecommendations(req, company, base);
    return {
        type: 'calculation', period: { start, end }, employees: staff.length, attendanceRecords,
        expectedAttendanceRecords, missingRecords: Math.max(0, expectedAttendanceRecords - attendanceRecords),
        repeatedLateness, employeeSignals: rows.slice(0, 50), salaryRecommendations,
        recommendations: repeatedLateness ? ['Review schedules, approved late permissions and employee support needs before making payroll changes.'] : [],
        note: 'Expected records use configured company working days and each employee account creation date. Company holidays and individual schedule exceptions are not configured here, so missing-record counts are review signals only. Attendance patterns are not disciplinary conclusions.'
    };
}

async function attendanceSalaryRecommendations(req, company, base) {
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const policy = company?.settings || {};
    const workingDays = Array.isArray(policy.workingDays) ? policy.workingDays : [];
    const weekdayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const holidayKeys = new Set((policy.holidays || []).map(holiday => new Date(holiday.date).toISOString().slice(0, 10)));
    let workingDaysInMonth = 0;
    for (let day = 1; day <= new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate(); day++) {
        const date = new Date(now.getFullYear(), now.getMonth(), day);
        if (workingDays.includes(weekdayNames[date.getDay()]) && !holidayKeys.has(date.toISOString().slice(0, 10))) workingDaysInMonth++;
    }
    const employeeQuery = { company: req.user.company, role: 'employee', isActive: true, ...(base.branch ? { branch: base.branch } : {}) };
    const leaveBranchScope = base.branch && /^[a-f\d]{24}$/i.test(String(base.branch)) ? { branch: base.branch } : {};
    const leaveCompanyScope = /^[a-f\d]{24}$/i.test(String(req.user.company)) ? { company: req.user.company } : null;
    const [employees, attendance, approvedLeave] = await Promise.all([
        User.find(employeeQuery).select('_id firstName lastName baseSalary').lean(),
        Attendance.aggregate([
            { $match: { ...base, date: { $gte: monthStart, $lte: now } } },
            { $group: { _id: '$employee', absentDays: { $sum: { $cond: [{ $eq: ['$status', 'absent'] }, 1, 0] } }, lateMinutes: { $sum: '$workingHours.lateMinutes' }, earlyDepartureMinutes: { $sum: '$workingHours.earlyDepartureMinutes' } } }
        ]),
        leaveCompanyScope ? LeaveRequest.find({ ...leaveCompanyScope, status: 'approved', requestType: 'leave', startDate: { $lte: now }, endDate: { $gte: monthStart }, ...leaveBranchScope }).select('employee startDate endDate duration dayCount').lean() : Promise.resolve([])
    ]);
    const byEmployee = new Map(attendance.map(row => [String(row._id), row]));
    const leaveByEmployee = new Map();
    for (const leave of approvedLeave) leaveByEmployee.set(String(leave.employee), (leaveByEmployee.get(String(leave.employee)) || 0) + (Number(leave.dayCount) || (leave.duration === 'half_day' ? 0.5 : 1)));
    const recommendations = [];
    for (const employee of employees) {
        const records = byEmployee.get(String(employee._id));
        if (!records || (!records.absentDays && !records.lateMinutes && !records.earlyDepartureMinutes)) continue;
        const approvedLeaveDays = leaveByEmployee.get(String(employee._id)) || 0;
        const dailyRate = workingDaysInMonth > 0 ? (Number(employee.baseSalary) || 0) / workingDaysInMonth : 0;
        const adjustedAbsenceDays = Math.max(0, (records.absentDays || 0) - approvedLeaveDays);
        const absenceAmount = policy.autoDeductAbsence === false ? 0 : policy.absenceDeductionMode === 'fixed'
            ? Math.round((Number(policy.absenceDeductionAmount) || 0) * adjustedAbsenceDays)
            : Math.round(dailyRate * adjustedAbsenceDays * (Number(policy.absenceDeductionRate) || 0));
        const graceMinutes = Number(policy.lateGraceMinutes) || 0;
        const effectiveLateMinutes = Math.max(0, records.lateMinutes - graceMinutes);
        const lateAmount = policy.autoDeductLate === false ? 0 : policy.lateDeductionMode === 'fixed'
            ? Math.round((effectiveLateMinutes / 60) * (Number(policy.lateDeductionAmount) || 0))
            : Math.round((effectiveLateMinutes / 60) * dailyRate * (Number(policy.lateDeductionRate) || 0));
        const earlyDepartureMinutes = Number(records.earlyDepartureMinutes) || 0;
        if (!absenceAmount && !lateAmount && !earlyDepartureMinutes) continue;
        recommendations.push({
            employeeId: employee._id,
            employeeName: `${employee.firstName || ''} ${employee.lastName || ''}`.trim(),
            month: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`,
            recordedAbsenceDays: records.absentDays,
            approvedLeaveDays,
            adjustedAbsenceDays,
            recordedLateMinutes: records.lateMinutes,
            recordedEarlyDepartureMinutes: earlyDepartureMinutes,
            recommendedAbsenceDeduction: absenceAmount,
            recommendedLateDeduction: lateAmount,
            recommendedTotal: absenceAmount + lateAmount,
            policy: {
                absenceMode: policy.absenceDeductionMode || 'percentage',
                absenceValue: policy.absenceDeductionMode === 'fixed' ? Number(policy.absenceDeductionAmount) || 0 : Number(policy.absenceDeductionRate) || 0,
                lateMode: policy.lateDeductionMode || 'percentage',
                lateValue: policy.lateDeductionMode === 'fixed' ? Number(policy.lateDeductionAmount) || 0 : Number(policy.lateDeductionRate) || 0,
                lateGraceMinutes: graceMinutes
            }
        });
    }
    return {
        period: { start: monthStart, end: now }, recommendations,
        note: 'Advisory estimates reconcile approved leave days against recorded absences, configured company holidays and early departures. These do not change payroll and exclude bonuses, advances, debt deductions, individual schedule exceptions, contract-specific rules and unapproved leave. Recheck attendance and obtain authorised approval before a payroll change.'
    };
}

async function customers(req, days = 90) {
    const base = scopeFor(req);
    const start = new Date(Date.now() - Math.min(Number(days) || 90, 730) * 86400000);
    const query = { ...base, isActive: true };
    const recentCutoff = new Date(Date.now() - Math.min(Number(days) || 90, 730) * 86400000);
    const retentionCutoff = new Date(Date.now() - Math.min(30, Math.max(7, Number(days) || 90)) * 86400000);
    const [total, active, spending, inactive, lapsed, cohorts] = await Promise.all([
        Customer.countDocuments(query),
        Customer.countDocuments({ ...query, lastOrderAt: { $gte: start } }),
        Receipt.aggregate([
            { $match: { ...base, status: 'finalized', paymentStatus: 'confirmed', createdAt: { $gte: start }, 'customer.customerId': { $ne: null } } },
            { $group: { _id: '$customer.customerId', orders: { $sum: 1 }, spent: { $sum: '$totalAmount' } } },
            { $sort: { spent: -1 } }, { $limit: 20 }
        ]),
        Customer.countDocuments({ ...query, $or: [{ lastOrderAt: null }, { lastOrderAt: { $lt: start } }] })
        ,Customer.countDocuments({ ...query, lastOrderAt: { $gte: start, $lt: retentionCutoff } }),
        Receipt.aggregate([
            { $match: { ...base, status: 'finalized', paymentStatus: 'confirmed', createdAt: { $gte: start }, 'customer.customerId': { $ne: null } } },
            { $group: { _id: '$customer.customerId', firstOrder: { $min: '$createdAt' }, orders: { $sum: 1 }, revenue: { $sum: '$totalAmount' } } },
            { $project: { cohort: { $dateToString: { format: '%Y-%m', date: '$firstOrder' } }, orders: 1, revenue: 1 } },
            { $group: { _id: '$cohort', customers: { $sum: 1 }, repeatCustomers: { $sum: { $cond: [{ $gt: ['$orders', 1] }, 1, 0] } }, revenue: { $sum: '$revenue' }, averageLifetimeValue: { $avg: '$revenue' } } },
            { $sort: { _id: 1 } }
        ]).catch(() => [])
    ]);
    const trackedOrders = spending.reduce((sum, row) => sum + row.orders, 0);
    return {
        type: 'calculation', period: { start, end: new Date() }, totalCustomers: total,
        activeCustomers: active, inactiveCustomers: inactive,
        lapsedCustomers: lapsed,
        retentionWindow: { start: retentionCutoff, end: new Date() },
        repeatCustomersInTopSpenders: spending.filter(row => row.orders > 1).length,
        trackedCustomerOrders: trackedOrders,
        averageOrderValueForTopSpenders: trackedOrders ? Math.round(spending.reduce((sum, row) => sum + row.spent, 0) / trackedOrders * 100) / 100 : 0,
        topCustomers: spending,
        cohorts: cohorts || [],
        customerLifetimeValue: spending.length ? Math.round(spending.reduce((sum, row) => sum + (Number(row.spent) || 0), 0) / spending.length * 100) / 100 : 0,
        churn: { lapsedCustomers: lapsed, inactiveCustomers: inactive, windowDays: Math.min(30, Math.max(7, Number(days) || 90)) },
        segments: { high_value: spending.filter(row => Number(row.spent) >= (spending[0]?.spent || 0) * 0.5).length, repeat: spending.filter(row => row.orders > 1).length, one_time: spending.filter(row => row.orders === 1).length },
        recommendations: (inactive || lapsed) ? ['Review lapsed and inactive customer records for retention opportunities without exposing private data unnecessarily.'] : [],
        note: 'Repeat-purchase metrics are calculated for the 20 highest-spend customers with identified customer records in this period; they do not represent every customer.'
    };
}

async function suppliers(req, days = 180) {
    const base = scopeFor(req);
    const start = new Date(Date.now() - Math.min(Number(days) || 180, 730) * 86400000);
    const [rows, priceHistory, deliveryRows] = await Promise.all([
        PreRecord.aggregate([
            { $match: { ...base, createdAt: { $gte: start }, status: { $in: ['confirmed', 'pending', 'confirming'] }, 'supplier.name': { $nin: ['', null] } } },
            { $group: { _id: '$supplier.name', purchases: { $sum: 1 }, spend: { $sum: '$totalCost' }, pending: { $sum: { $cond: [{ $in: ['$status', ['pending', 'confirming']] }, 1, 0] } }, lastPurchase: { $max: '$purchaseDate' } } },
            { $sort: { spend: -1 } }, { $limit: 100 }
        ]),
        PreRecord.aggregate([
            { $match: { ...base, createdAt: { $gte: start }, status: 'confirmed', 'supplier.name': { $nin: ['', null] } } },
            { $unwind: '$items' },
            { $match: { 'items.itemCode': { $nin: ['', null] }, 'items.unitCost': { $gte: 0 } } },
            { $sort: { purchaseDate: 1, createdAt: 1 } },
            { $group: { _id: { supplier: '$supplier.name', itemCode: '$items.itemCode', itemName: '$items.itemName' }, firstUnitCost: { $first: '$items.unitCost' }, latestUnitCost: { $last: '$items.unitCost' }, firstPurchase: { $first: '$purchaseDate' }, latestPurchase: { $last: '$purchaseDate' }, observations: { $sum: 1 } } },
            { $match: { observations: { $gte: 2 } } },
            { $project: { _id: 0, supplier: '$_id.supplier', itemCode: '$_id.itemCode', itemName: '$_id.itemName', firstUnitCost: 1, latestUnitCost: 1, firstPurchase: 1, latestPurchase: 1, observations: 1, changeAmount: { $subtract: ['$latestUnitCost', '$firstUnitCost'] }, changePercent: { $cond: [{ $gt: ['$firstUnitCost', 0] }, { $multiply: [{ $divide: [{ $subtract: ['$latestUnitCost', '$firstUnitCost'] }, '$firstUnitCost'] }, 100] }, null] } } },
            { $sort: { latestPurchase: -1 } }, { $limit: 100 }
        ]),
        PreRecord.aggregate([
            { $match: { ...base, createdAt: { $gte: start }, 'supplier.name': { $nin: ['', null] }, expectedDeliveryDate: { $ne: null } } },
            { $group: { _id: '$supplier.name', scheduled: { $sum: 1 }, delivered: { $sum: { $cond: [{ $eq: ['$deliveryStatus', 'delivered'] }, 1, 0] } }, late: { $sum: { $cond: [{ $eq: ['$deliveryStatus', 'late'] }, 1, 0] } }, averageDeliveryDays: { $avg: { $cond: [{ $and: [{ $ne: ['$deliveredAt', null] }, { $ne: ['$purchaseDate', null] }] }, { $divide: [{ $subtract: ['$deliveredAt', '$purchaseDate'] }, 86400000] }, null] } } } },
            { $project: { _id: 0, supplier: '$_id', scheduled: 1, delivered: 1, late: 1, onTimeRatePercent: { $cond: [{ $gt: ['$scheduled', 0] }, { $multiply: [{ $divide: [{ $subtract: ['$delivered', '$late'] }, '$scheduled'] }, 100] }, null] }, averageDeliveryDays: 1 } }
        ])
    ]);
    const deliveryReliability = (deliveryRows || []).map(row => ({ ...row, onTimeRatePercent: row.onTimeRatePercent === null ? null : Math.round(row.onTimeRatePercent * 100) / 100, averageDeliveryDays: row.averageDeliveryDays === null ? null : Math.round(row.averageDeliveryDays * 100) / 100 }));
    const deliveryBySupplier = new Map(deliveryReliability.map(row => [String(row.supplier), row]));
    const supplierScores = rows.map(row => { const delivery = deliveryBySupplier.get(String(row._id)); const priceChanges = priceHistory.filter(item => item.supplier === row._id && Number(item.changeAmount) > 0).length; const deliveryScore = delivery?.onTimeRatePercent == null ? 50 : delivery.onTimeRatePercent; const priceScore = Math.max(0, 100 - priceChanges * 10); const pendingPenalty = row.purchases ? Math.min(30, row.pending / row.purchases * 100) : 0; return { supplier: row._id, score: Math.round((deliveryScore * 0.5 + priceScore * 0.3 + (100 - pendingPenalty) * 0.2) * 100) / 100, components: { deliveryScore, priceStabilityScore: priceScore, pendingReliabilityScore: Math.round(100 - pendingPenalty) } }; });
    const recommendations = [];
    if (rows.some(row => row.pending > 0)) recommendations.push('Review pending purchase confirmations before treating stock as received.');
    if (priceHistory.some(row => row.changeAmount > 0)) recommendations.push('Review confirmed supplier price increases for comparable item codes before the next purchase.');
    if (deliveryReliability.some(row => row.late > 0)) recommendations.push('Review suppliers with recorded late deliveries and update lead-time assumptions before replenishment.');
    return {
        type: 'calculation', period: { start, end: new Date() }, suppliers: rows,
        confirmedItemPriceChanges: priceHistory, deliveryReliability, supplierScores, recommendations,
        note: 'Price movement compares confirmed recorded unit costs per supplier and item code. Delivery reliability is calculated only where expected delivery and delivery status records exist; missing delivery data is not treated as on-time.'
    };
}

async function payrollWorkforce(req, months = 3) {
    const base = scopeFor(req);
    const employeeQuery = { company: req.user.company, role: 'employee', isActive: true, ...(base.branch ? { branch: base.branch } : {}) };
    const periodStart = new Date(); periodStart.setMonth(periodStart.getMonth() - Math.min(Number(months) || 3, 24));
    const [employees, salaries] = await Promise.all([
        User.find(employeeQuery).select('_id firstName lastName baseSalary companyDebts').lean(),
        Salary.find({ ...base, createdAt: { $gte: periodStart } }).select('employee period baseSalary earnings deductions totalDeductions totalAdvances netSalary payment bonusApproval attendanceSummary').sort({ period: -1 }).lean()
    ]);
    const byEmployee = new Map();
    for (const salary of salaries) {
        const key = String(salary.employee); const row = byEmployee.get(key) || { periods: 0, paidPeriods: 0, basePay: 0, bonuses: 0, overtimePay: 0, allowances: 0, deductions: 0, advances: 0, netSalary: 0, pendingBonuses: 0, attendance: 0 };
        row.periods++; row.paidPeriods += salary.payment?.status === 'paid' ? 1 : 0; row.basePay += Number(salary.earnings?.basePay || 0); row.bonuses += Number(salary.earnings?.bonus || 0); row.overtimePay += Number(salary.earnings?.overtimePay || 0); row.allowances += Number(salary.earnings?.allowances || 0); row.deductions += Number(salary.totalDeductions || 0); row.advances += Number(salary.totalAdvances || 0); row.netSalary += Number(salary.netSalary || 0); row.pendingBonuses += salary.bonusApproval?.status === 'pending' ? 1 : 0; row.attendance += Number(salary.attendanceSummary?.totalDays || 0); byEmployee.set(key, row);
    }
    const staff = employees.map(employee => {
        const salary = byEmployee.get(String(employee._id)) || { periods: 0, paidPeriods: 0, basePay: 0, bonuses: 0, overtimePay: 0, allowances: 0, deductions: 0, advances: 0, netSalary: 0, pendingBonuses: 0, attendance: 0 };
        const debts = (employee.companyDebts || []).filter(debt => debt.status === 'active');
        return { employeeId: employee._id, employeeName: `${employee.firstName || ''} ${employee.lastName || ''}`.trim(), ...salary, activeDebtBalance: debts.reduce((sum, debt) => sum + (Number(debt.remainingAmount) || 0), 0), monthlyDebtDeduction: debts.reduce((sum, debt) => sum + (Number(debt.monthlyDeduction) || 0), 0), policyCoverage: { bonus: salary.pendingBonuses ? 'pending_approval' : 'recorded', deductions: salary.deductions > 0 ? 'recorded' : 'none_recorded', debt: debts.length ? 'recorded' : 'none_recorded' } };
    });
    return { type: 'calculation', period: { start: periodStart, end: new Date() }, employees: staff, totals: { salaryRecords: salaries.length, pendingBonusApprovals: staff.reduce((sum, row) => sum + row.pendingBonuses, 0), activeDebtBalance: staff.reduce((sum, row) => sum + row.activeDebtBalance, 0), unpaidPeriods: staff.reduce((sum, row) => sum + Math.max(0, row.periods - row.paidPeriods), 0) }, recommendations: staff.filter(row => row.pendingBonuses || row.periods - row.paidPeriods > 0 || row.activeDebtBalance > 0).map(row => ({ employeeId: row.employeeId, reason: row.pendingBonuses ? 'Bonus approval is pending.' : row.periods - row.paidPeriods > 0 ? 'A salary period is not marked paid.' : 'An active company debt remains.' })), note: 'This report reads existing salary, approval, payment, attendance and company-debt records. It does not calculate jurisdiction-specific tax, pension or insurance rules, and it never changes payroll.' };
}

async function workloadAnalysis(req, days = 30) {
    const base = scopeFor(req); const end = new Date(Date.now() + Math.min(Number(days) || 30, 180) * 86400000); const start = new Date();
    const employeeBase = { company: req.user.company, role: 'employee', isActive: true, ...(base.branch ? { branch: base.branch } : {}) };
    const [employees, schedules, tasks] = await Promise.all([
        User.find(employeeBase).select('_id firstName lastName branch').lean(),
        EmployeeSchedule.find({ company: req.user.company, ...base, isActive: true }).lean(),
        WorkforceTask.find({ company: req.user.company, ...base, status: { $in: ['planned', 'in_progress'] }, $or: [{ dueAt: null }, { dueAt: { $lte: end } }] }).lean()
    ]);
    const scheduleHours = new Map(); for (const schedule of schedules) { const startParts = String(schedule.startTime).split(':').map(Number); const endParts = String(schedule.endTime).split(':').map(Number); const hours = Math.max(0, (endParts[0] * 60 + endParts[1] - startParts[0] * 60 - startParts[1]) / 60); scheduleHours.set(String(schedule.employee), (scheduleHours.get(String(schedule.employee)) || 0) + hours); }
    const taskHours = new Map(); for (const task of tasks) taskHours.set(String(task.assignee), (taskHours.get(String(task.assignee)) || 0) + (Number(task.estimatedHours) || 0));
    const rows = employees.map(employee => { const availableWeeklyHours = scheduleHours.get(String(employee._id)) || 0; const assignedHours = taskHours.get(String(employee._id)) || 0; return { employeeId: employee._id, employeeName: `${employee.firstName || ''} ${employee.lastName || ''}`.trim(), scheduledWeeklyHours: Math.round(availableWeeklyHours * 100) / 100, assignedTaskHours: Math.round(assignedHours * 100) / 100, utilizationPercent: availableWeeklyHours ? Math.round(assignedHours / availableWeeklyHours * 10000) / 100 : null, taskCount: tasks.filter(task => String(task.assignee) === String(employee._id)).length, staffingSignal: !availableWeeklyHours ? 'schedule_missing' : assignedHours > availableWeeklyHours ? 'over_capacity' : assignedHours < availableWeeklyHours * 0.5 ? 'under_allocated' : 'balanced' }; });
    return { type: 'calculation', period: { start, end }, employees: rows, openTasks: tasks.length, totals: { overCapacity: rows.filter(row => row.staffingSignal === 'over_capacity').length, missingSchedules: rows.filter(row => row.staffingSignal === 'schedule_missing').length, underAllocated: rows.filter(row => row.staffingSignal === 'under_allocated').length }, recommendations: rows.filter(row => row.staffingSignal !== 'balanced').map(row => ({ employeeId: row.employeeId, signal: row.staffingSignal, action: row.staffingSignal === 'over_capacity' ? 'Redistribute tasks or approve additional staffing.' : row.staffingSignal === 'schedule_missing' ? 'Configure an employee schedule before interpreting utilization.' : 'Review workload allocation and planned duties.' })), note: 'Capacity is estimated from recurring schedule hours and assigned task estimates. It is not proof of productivity, attendance or performance.' };
}

module.exports = { workforce, attendanceSalaryRecommendations, customers, suppliers, payrollWorkforce, workloadAnalysis };
