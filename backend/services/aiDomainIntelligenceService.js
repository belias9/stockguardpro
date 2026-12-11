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

function monthDistance(from, to) { const a = String(from).slice(0, 7).split('-').map(Number); const b = String(to).slice(0, 7).split('-').map(Number); return (b[0] - a[0]) * 12 + b[1] - a[1]; }
const CUSTOMER_NET_SALES = { $max: [0, { $subtract: [{ $subtract: [{ $ifNull: ['$subtotal', '$totalAmount'] }, { $ifNull: ['$totalDiscount', 0] }] }, { $ifNull: ['$totalTax', 0] }] }] };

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
        const effectiveEarlyDepartureMinutes = Math.max(0, earlyDepartureMinutes - (Number(policy.earlyDepartureGraceMinutes) || 0));
        const earlyDepartureAmount = policy.autoDeductEarlyDeparture === true ? policy.earlyDepartureDeductionMode === 'fixed'
            ? Math.round((effectiveEarlyDepartureMinutes / 60) * (Number(policy.earlyDepartureDeductionAmount) || 0))
            : Math.round((effectiveEarlyDepartureMinutes / 60) * dailyRate * (Number(policy.earlyDepartureDeductionRate) || 0)) : 0;
        const recommendedTotal = absenceAmount + lateAmount + earlyDepartureAmount;
        if (!recommendedTotal) continue;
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
            recommendedEarlyDepartureDeduction: earlyDepartureAmount,
            recommendedTotal,
            policy: {
                absenceMode: policy.absenceDeductionMode || 'percentage',
                absenceValue: policy.absenceDeductionMode === 'fixed' ? Number(policy.absenceDeductionAmount) || 0 : Number(policy.absenceDeductionRate) || 0,
                lateMode: policy.lateDeductionMode || 'percentage',
                lateValue: policy.lateDeductionMode === 'fixed' ? Number(policy.lateDeductionAmount) || 0 : Number(policy.lateDeductionRate) || 0,
                lateGraceMinutes: graceMinutes,
                earlyDepartureMode: policy.earlyDepartureDeductionMode || 'percentage',
                earlyDepartureValue: policy.earlyDepartureDeductionMode === 'fixed' ? Number(policy.earlyDepartureDeductionAmount) || 0 : Number(policy.earlyDepartureDeductionRate) || 0,
                earlyDepartureGraceMinutes: Number(policy.earlyDepartureGraceMinutes) || 0
            }
        });
    }
    return {
        period: { start: monthStart, end: now }, recommendations,
        note: 'Advisory estimates reconcile approved leave days against recorded absences and apply company-configured absence, lateness and early-departure rules. Early-departure deductions are disabled unless the employer enables and configures them. Company holidays inform working-day estimates. These do not change payroll and exclude bonuses, advances, debt deductions, individual schedule exceptions, contract-specific rules and unapproved leave. Recheck attendance and obtain authorised approval before a payroll change.'
    };
}

async function customers(req, days = 90) {
    const base = scopeFor(req);
    const start = new Date(Date.now() - Math.min(Number(days) || 90, 730) * 86400000);
    const query = { ...base, isActive: true };
    const retentionCutoff = new Date(Date.now() - Math.min(30, Math.max(7, Number(days) || 90)) * 86400000);
    const [total, active, spending, inactive, lapsed, lifetime] = await Promise.all([
        Customer.countDocuments(query),
        Customer.countDocuments({ ...query, lastOrderAt: { $gte: start } }),
        Receipt.aggregate([
            { $match: { ...base, status: 'finalized', paymentStatus: 'confirmed', createdAt: { $gte: start }, 'customer.customerId': { $ne: null } } },
            { $group: { _id: '$customer.customerId', orders: { $sum: 1 }, spent: { $sum: CUSTOMER_NET_SALES } } },
            { $sort: { spent: -1 } }, { $limit: 20 }
        ]),
        Customer.countDocuments({ ...query, $or: [{ lastOrderAt: null }, { lastOrderAt: { $lt: start } }] }),
        Customer.countDocuments({ ...query, lastOrderAt: { $ne: null, $lt: retentionCutoff } }),
        Receipt.aggregate([
            { $match: { ...base, status: 'finalized', paymentStatus: 'confirmed', 'customer.customerId': { $ne: null } } },
            { $group: { _id: '$customer.customerId', orders: { $sum: 1 }, lifetimeSpend: { $sum: CUSTOMER_NET_SALES }, firstOrderAt: { $min: '$createdAt' }, lastOrderAt: { $max: '$createdAt' }, activityMonths: { $addToSet: { $dateToString: { format: '%Y-%m', date: '$createdAt' } } } } },
            { $project: { _id: 1, orders: 1, lifetimeSpend: 1, firstOrderAt: 1, lastOrderAt: 1, activityMonths: 1 } }
        ]).catch(() => [])
    ]);
    const trackedOrders = spending.reduce((sum, row) => sum + row.orders, 0);
    const lifetimeRows = lifetime || [];
    const lifetimeSpendTotal = lifetimeRows.reduce((sum, row) => sum + (Number(row.lifetimeSpend) || 0), 0);
    const lifetimeRepeatCustomers = lifetimeRows.filter(row => Number(row.orders) > 1).length;
    const valueThreshold = lifetimeRows.length ? [...lifetimeRows].map(row => Number(row.lifetimeSpend) || 0).sort((a, b) => a - b)[Math.floor((lifetimeRows.length - 1) * 0.8)] : null;
    const asOf = Date.now(); const recentWindowDays = Math.min(30, Math.max(7, Number(days) || 90));
    const lifecycleSegments = { recent_one_time: 0, recent_repeat: 0, at_risk: 0, lapsed: 0, high_value: 0, purchaseHistoryCoverage: lifetimeRows.length };
    for (const row of lifetimeRows) {
        const daysSincePurchase = row.lastOrderAt ? Math.max(0, (asOf - new Date(row.lastOrderAt).getTime()) / 86400000) : Infinity;
        if (Number(row.orders) <= 1 && daysSincePurchase <= recentWindowDays) lifecycleSegments.recent_one_time++;
        else if (Number(row.orders) > 1 && daysSincePurchase <= recentWindowDays) lifecycleSegments.recent_repeat++;
        else if (daysSincePurchase <= 90) lifecycleSegments.at_risk++;
        else lifecycleSegments.lapsed++;
        if (valueThreshold !== null && Number(row.lifetimeSpend) >= valueThreshold) lifecycleSegments.high_value++;
    }
    const cohortGroups = new Map();
    for (const row of lifetimeRows) {
        if (!row.firstOrderAt || new Date(row.firstOrderAt) < start) continue;
        const cohortMonth = new Date(row.firstOrderAt).toISOString().slice(0, 7);
        const cohort = cohortGroups.get(cohortMonth) || { _id: cohortMonth, customers: 0, retained: Array(12).fill(0), revenue: 0 };
        cohort.customers++;
        cohort.revenue += Number(row.lifetimeSpend) || 0;
        for (const activityMonth of row.activityMonths || []) { const monthIndex = monthDistance(cohortMonth, activityMonth); if (monthIndex >= 0 && monthIndex < 12) cohort.retained[monthIndex]++; }
        cohortGroups.set(cohortMonth, cohort);
    }
    const currentMonth = new Date().toISOString().slice(0, 7);
    const retentionCohorts = [...cohortGroups.values()].sort((a, b) => a._id.localeCompare(b._id)).map(cohort => {
        const observedThroughMonth = Math.min(11, monthDistance(cohort._id, currentMonth));
        const retainedCustomersByMonth = cohort.retained.map((count, month) => month <= observedThroughMonth ? count : null);
        return { _id: cohort._id, customers: cohort.customers, observedThroughMonth, retainedCustomersByMonth, retentionPercentByMonth: retainedCustomersByMonth.map(count => count === null ? null : cohort.customers ? Math.round(count / cohort.customers * 10000) / 100 : 0), lifetimeSpend: Math.round(cohort.revenue * 100) / 100 };
    });
    return {
        type: 'calculation', period: { start, end: new Date() }, totalCustomers: total,
        activeCustomers: active, inactiveCustomers: inactive,
        lapsedCustomers: lapsed,
        retentionWindow: { start: retentionCutoff, end: new Date() },
        repeatCustomersInTopSpenders: spending.filter(row => row.orders > 1).length,
        trackedCustomerOrders: trackedOrders,
        averageOrderValueForTopSpenders: trackedOrders ? Math.round(spending.reduce((sum, row) => sum + row.spent, 0) / trackedOrders * 100) / 100 : 0,
        topCustomers: spending,
        cohorts: retentionCohorts,
        customerLifetimeValue: lifetimeRows.length ? Math.round(lifetimeSpendTotal / lifetimeRows.length * 100) / 100 : 0,
        lifetimeCustomerCoverage: lifetimeRows.length,
        churn: { lapsedCustomers: lapsed, inactiveCustomers: inactive, windowDays: Math.min(30, Math.max(7, Number(days) || 90)), definition: 'Customers with a recorded last purchase before the end of the configured recent-purchase window.' },
        segments: { high_value_top_spenders: spending.filter(row => Number(row.spent) >= (spending[0]?.spent || 0) * 0.5).length, repeat_in_period_top_spenders: spending.filter(row => row.orders > 1).length, one_time_in_period_top_spenders: spending.filter(row => row.orders === 1).length, lifetimeRepeatCustomers },
        lifecycleSegments,
        cohortBasis: 'Cohorts use each customer’s first recorded finalized receipt; cohort membership is limited to first purchases within the selected reporting window. Retention counts subsequent months with at least one confirmed purchase.',
        recommendations: (inactive || lapsed) ? ['Review lapsed and inactive customer records for retention opportunities without exposing private data unnecessarily.'] : [],
        note: 'Spend, lifetime value and cohort revenue use confirmed receipt sales net of recorded tax and discounts. Top-spender segments cover the 20 highest-spend identified customers in the selected period. Lifecycle segments use last recorded confirmed purchase and a 90-day lapsed threshold; high-value is the top 20% by recorded spend, with ties included. Lifetime value and repeat-customer totals use all recorded finalized receipts with a customer ID across the accessible scope. Cohorts include new identified customers first recorded within the selected period; walk-in or unlinked receipts are excluded.'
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
            { $match: { ...base, createdAt: { $gte: start }, status: 'confirmed', 'supplier.name': { $nin: ['', null] }, $or: [{ expectedDeliveryDate: { $ne: null, $lte: new Date() } }, { deliveryStatus: { $in: ['delivered', 'late'] } }] } },
            { $group: {
                _id: '$supplier.name',
                dueDeliveries: { $sum: { $cond: [{ $and: [{ $ne: ['$expectedDeliveryDate', null] }, { $lte: ['$expectedDeliveryDate', new Date()] }] }, 1, 0] } },
                observedDeliveries: { $sum: { $cond: [{ $and: [{ $ne: ['$expectedDeliveryDate', null] }, { $in: ['$deliveryStatus', ['delivered', 'late']] }, { $ne: ['$deliveredAt', null] }] }, 1, 0] } },
                onTimeDeliveries: { $sum: { $cond: [{ $and: [{ $ne: ['$expectedDeliveryDate', null] }, { $eq: ['$deliveryStatus', 'delivered'] }, { $ne: ['$deliveredAt', null] }, { $lte: ['$deliveredAt', '$expectedDeliveryDate'] }] }, 1, 0] } },
                lateDeliveries: { $sum: { $cond: [{ $and: [{ $ne: ['$expectedDeliveryDate', null] }, { $ne: ['$deliveredAt', null] }, { $gt: ['$deliveredAt', '$expectedDeliveryDate'] }] }, 1, 0] } },
                overdueUnconfirmed: { $sum: { $cond: [{ $and: [{ $ne: ['$expectedDeliveryDate', null] }, { $lte: ['$expectedDeliveryDate', new Date()] }, { $in: ['$deliveryStatus', ['not_scheduled', 'scheduled']] }] }, 1, 0] } },
                qualityAssessments: { $sum: { $cond: [{ $in: ['$deliveryQuality', ['acceptable', 'issues']] }, 1, 0] } },
                qualityIssueDeliveries: { $sum: { $cond: [{ $eq: ['$deliveryQuality', 'issues'] }, 1, 0] } },
                averageDeliveryDays: { $avg: { $cond: [{ $and: [{ $eq: ['$deliveryStatus', 'delivered'] }, { $ne: ['$deliveredAt', null] }, { $ne: ['$purchaseDate', null] }] }, { $divide: [{ $subtract: ['$deliveredAt', '$purchaseDate'] }, 86400000] }, null] } }
            } },
            { $project: { _id: 0, supplier: '$_id', dueDeliveries: 1, observedDeliveries: 1, onTimeDeliveries: 1, lateDeliveries: 1, overdueUnconfirmed: 1, qualityAssessments: 1, qualityIssueDeliveries: 1, qualityIssueRatePercent: { $cond: [{ $gt: ['$qualityAssessments', 0] }, { $multiply: [{ $divide: ['$qualityIssueDeliveries', '$qualityAssessments'] }, 100] }, null] }, onTimeRatePercent: { $cond: [{ $gt: ['$observedDeliveries', 0] }, { $multiply: [{ $divide: ['$onTimeDeliveries', '$observedDeliveries'] }, 100] }, null] }, averageDeliveryDays: 1 } }
        ])
    ]);
    const deliveryReliability = (deliveryRows || []).map(row => ({ ...row, onTimeRatePercent: row.onTimeRatePercent === null ? null : Math.round(row.onTimeRatePercent * 100) / 100, averageDeliveryDays: row.averageDeliveryDays === null ? null : Math.round(row.averageDeliveryDays * 100) / 100 }));
    const deliveryBySupplier = new Map(deliveryReliability.map(row => [String(row.supplier), row]));
    const supplierScores = rows.map(row => {
        const delivery = deliveryBySupplier.get(String(row._id));
        const comparablePrices = priceHistory.filter(item => item.supplier === row._id);
        const components = {
            deliveryScore: delivery?.observedDeliveries ? delivery.onTimeRatePercent : null,
            priceStabilityScore: comparablePrices.length ? Math.round(comparablePrices.filter(item => Number(item.changePercent) <= 0).length / comparablePrices.length * 10000) / 100 : null,
            pendingReliabilityScore: row.purchases ? Math.round((row.purchases - row.pending) / row.purchases * 10000) / 100 : null,
            qualityScore: delivery?.qualityAssessments ? Math.round((1 - delivery.qualityIssueDeliveries / delivery.qualityAssessments) * 10000) / 100 : null
        };
        const weights = { deliveryScore: 0.5, priceStabilityScore: 0.3, pendingReliabilityScore: 0.2 };
        const present = Object.entries(components).filter(([key, value]) => key !== 'qualityScore' && value !== null && Number.isFinite(value));
        const weightTotal = present.reduce((sum, [key]) => sum + weights[key], 0);
        const score = weightTotal ? Math.round(present.reduce((sum, [key, value]) => sum + value * weights[key], 0) / weightTotal * 100) / 100 : null;
        return { supplier: row._id, score, components, evidenceCoverage: present.length, qualityAssessmentCoverage: delivery?.qualityAssessments || 0 };
    });
    const recommendations = [];
    if (rows.some(row => row.pending > 0)) recommendations.push('Review pending purchase confirmations before treating stock as received.');
    if (priceHistory.some(row => row.changeAmount > 0)) recommendations.push('Review confirmed supplier price increases for comparable item codes before the next purchase.');
    if (deliveryReliability.some(row => row.lateDeliveries > 0 || row.overdueUnconfirmed > 0)) recommendations.push('Review overdue supplier deliveries and update lead-time assumptions only after confirming actual delivery records.');
    return {
        type: 'calculation', period: { start, end: new Date() }, suppliers: rows,
        confirmedItemPriceChanges: priceHistory, deliveryReliability, supplierScores, recommendations,
        note: 'Price stability compares recorded first and latest confirmed costs for matching item codes. On-time rates use only completed deliveries with an expected date and observed delivery timestamp; overdue scheduled records are surfaced separately and missing outcomes are not scored as on-time. Quality evidence uses only deliveries explicitly assessed as acceptable or issues, with unknown assessments excluded; it is reported separately and is not included in the 50% delivery, 30% price stability, 20% purchase confirmation composite. Scores are descriptive, not predictive.'
    };
}

async function payrollWorkforce(req, months = 3) {
    const base = scopeFor(req);
    const employeeQuery = { company: req.user.company, role: 'employee', isActive: true, ...(base.branch ? { branch: base.branch } : {}) };
    const periodStart = new Date(); periodStart.setMonth(periodStart.getMonth() - Math.min(Number(months) || 3, 24));
    const [employees, salaries, company] = await Promise.all([
        User.find(employeeQuery).select('_id firstName lastName baseSalary companyDebts').lean(),
        Salary.find({ ...base, createdAt: { $gte: periodStart } }).select('employee period baseSalary earnings deductions advances totalDeductions totalAdvances netSalary payment bonusApproval attendanceSummary').sort({ period: -1 }).lean(),
        Company.findById(req.user.company).select('settings').lean()
    ]);
    const payrollRules = company?.settings?.payrollRules || {};
    const byEmployee = new Map();
    for (const salary of salaries) {
        const key = String(salary.employee); const row = byEmployee.get(key) || { periods: 0, paidPeriods: 0, basePay: 0, bonuses: 0, overtimePay: 0, allowances: 0, commission: 0, deductions: 0, deductionsByType: {}, approvedAdvances: 0, pendingAdvances: 0, rejectedAdvances: 0, netSalary: 0, pendingBonuses: 0, attendanceDays: 0, leaveDays: 0 };
        row.periods++; row.paidPeriods += salary.payment?.status === 'paid' ? 1 : 0; row.basePay += Number(salary.earnings?.basePay || 0);
        const bonusStatus = salary.bonusApproval?.status || 'not_required'; if (['approved', 'not_required'].includes(bonusStatus)) row.bonuses += Number(salary.earnings?.bonus || 0); else if (bonusStatus === 'pending') row.pendingBonuses++;
        row.overtimePay += Number(salary.earnings?.overtimePay || 0); row.allowances += Number(salary.earnings?.allowances || 0); row.commission += Number(salary.earnings?.commission || 0);
        row.deductions += Number(salary.totalDeductions || 0); for (const deduction of salary.deductions || []) { const type = String(deduction.type || 'other'); row.deductionsByType[type] = (row.deductionsByType[type] || 0) + (Number(deduction.amount) || 0); }
        for (const advance of salary.advances || []) { const amount = Number(advance.amount) || 0; if (advance.status === 'approved') row.approvedAdvances += amount; else if (advance.status === 'pending') row.pendingAdvances += amount; else if (advance.status === 'rejected') row.rejectedAdvances += amount; }
        row.netSalary += Number(salary.netSalary || 0); row.attendanceDays += Number(salary.attendanceSummary?.totalDays || 0); row.leaveDays += Number(salary.attendanceSummary?.leaveDays || 0); byEmployee.set(key, row);
    }
    const staff = employees.map(employee => {
        const salary = byEmployee.get(String(employee._id)) || { periods: 0, paidPeriods: 0, basePay: 0, bonuses: 0, overtimePay: 0, allowances: 0, commission: 0, deductions: 0, deductionsByType: {}, approvedAdvances: 0, pendingAdvances: 0, rejectedAdvances: 0, netSalary: 0, pendingBonuses: 0, attendanceDays: 0, leaveDays: 0 };
        const debts = (employee.companyDebts || []).filter(debt => debt.status === 'active');
        const statutory = Object.fromEntries([['tax', payrollRules.taxEnabled], ['pension', payrollRules.pensionEnabled], ['insurance', payrollRules.insuranceEnabled]].map(([type, enabled]) => { const configuredRate = enabled ? Number(payrollRules[`${type}${type === 'tax' ? 'Rate' : 'EmployeeRate'}`]) || 0 : null; const recordedAmount = Number(salary.deductionsByType[type]) || 0; return [type, { configured: !!enabled, configuredRate, recordedAmount, coverage: !enabled ? 'not_enabled' : configuredRate <= 0 ? 'enabled_zero_rate' : recordedAmount > 0 ? 'recorded' : 'enabled_without_recorded_deduction' }]; }));
        return { employeeId: employee._id, employeeName: `${employee.firstName || ''} ${employee.lastName || ''}`.trim(), ...salary, activeDebtBalance: debts.reduce((sum, debt) => sum + (Number(debt.remainingAmount) || 0), 0), monthlyDebtDeduction: debts.reduce((sum, debt) => sum + (Number(debt.monthlyDeduction) || 0), 0), statutoryDeductions: statutory, policyCoverage: { bonus: salary.pendingBonuses ? 'pending_approval' : salary.bonuses > 0 ? 'recorded' : 'none_recorded', advances: salary.pendingAdvances > 0 ? 'pending_approval' : salary.approvedAdvances > 0 ? 'approved_and_recorded' : 'none_recorded', debt: debts.length ? 'recorded' : 'none_recorded' } };
    });
    const totals = { salaryRecords: salaries.length, pendingBonusApprovals: staff.reduce((sum, row) => sum + row.pendingBonuses, 0), pendingAdvanceAmount: staff.reduce((sum, row) => sum + row.pendingAdvances, 0), approvedAdvanceAmount: staff.reduce((sum, row) => sum + row.approvedAdvances, 0), activeDebtBalance: staff.reduce((sum, row) => sum + row.activeDebtBalance, 0), unpaidPeriods: staff.reduce((sum, row) => sum + Math.max(0, row.periods - row.paidPeriods), 0), leaveDaysRecorded: staff.reduce((sum, row) => sum + row.leaveDays, 0) };
    const recommendations = staff.flatMap(row => {
        const reasons = [];
        if (row.pendingBonuses) reasons.push('Bonus approval is pending.');
        if (row.pendingAdvances) reasons.push('An advance request is awaiting approval; pending requests are not included in calculated salary deductions.');
        if (row.periods - row.paidPeriods > 0) reasons.push('A salary period is not marked paid.');
        if (row.activeDebtBalance > 0) reasons.push('An active company debt remains.');
        if (Object.values(row.statutoryDeductions).some(rule => rule.coverage === 'enabled_without_recorded_deduction')) reasons.push('A configured statutory deduction has no recorded deduction in the selected salary records.');
        return reasons.map(reason => ({ employeeId: row.employeeId, reason }));
    });
    return { type: 'calculation', period: { start: periodStart, end: new Date() }, configuredPayrollRules: { taxEnabled: !!payrollRules.taxEnabled, taxRate: Number(payrollRules.taxRate) || 0, pensionEnabled: !!payrollRules.pensionEnabled, pensionEmployeeRate: Number(payrollRules.pensionEmployeeRate) || 0, insuranceEnabled: !!payrollRules.insuranceEnabled, insuranceEmployeeRate: Number(payrollRules.insuranceEmployeeRate) || 0, overtimeMultiplier: Number(payrollRules.overtimeMultiplier) || null }, configuredHolidayCountInPeriod: (company?.settings?.holidays || []).filter(holiday => new Date(holiday.date) >= periodStart && new Date(holiday.date) <= new Date()).length, employees: staff, totals, recommendations, note: 'This report reads recorded salary, approval, payment, attendance, advance, debt and configured generic payroll-policy records. It reports recorded tax/pension/insurance amounts against employer-enabled settings but does not determine legal obligations, progressive tax, individual contracts or holiday entitlement. It never changes payroll.' };
}

async function workloadAnalysis(req, days = 30) {
    const base = scopeFor(req); const windowDays = Math.min(Number(days) || 30, 180); const end = new Date(Date.now() + windowDays * 86400000); const start = new Date(); const completedStart = new Date(start.getTime() - windowDays * 86400000);
    const employeeBase = { company: req.user.company, role: 'employee', isActive: true, ...(base.branch ? { branch: base.branch } : {}) };
    const [employees, schedules, tasks, completedTasks, company] = await Promise.all([
        User.find(employeeBase).select('_id firstName lastName branch').lean(),
        EmployeeSchedule.find({ company: req.user.company, ...base, isActive: true, $and: [{ $or: [{ activeFrom: null }, { activeFrom: { $lte: end } }] }, { $or: [{ activeUntil: null }, { activeUntil: { $gte: start } }] }] }).lean(),
        WorkforceTask.find({ company: req.user.company, ...base, status: { $in: ['planned', 'in_progress'] }, $or: [{ dueAt: null }, { dueAt: { $lte: end } }] }).lean(),
        WorkforceTask.find({ company: req.user.company, ...base, status: 'completed', completedAt: { $gte: completedStart, $lt: start } }).select('assignee estimatedHours actualHours completedAt dueAt').lean(),
        Company.findById(req.user.company).select('settings.timezone').lean()
    ]);
    const timezone = company?.settings?.timezone || 'UTC';
    const scheduleHours = calculateWeeklyScheduleHours(schedules, start, timezone);
    const scheduledWindowHours = calculateScheduledCapacityHours(schedules, start, end, timezone);
    const taskHours = new Map(); for (const task of tasks) taskHours.set(String(task.assignee), (taskHours.get(String(task.assignee)) || 0) + (Number(task.estimatedHours) || 0));
    const completedByEmployee = new Map(); for (const task of completedTasks) { const row = completedByEmployee.get(String(task.assignee)) || { completed: 0, estimatedHours: 0, actualHours: 0, onTime: 0 }; row.completed++; row.estimatedHours += Number(task.estimatedHours) || 0; row.actualHours += Number(task.actualHours) || 0; row.onTime += !task.dueAt || new Date(task.completedAt) <= new Date(task.dueAt) ? 1 : 0; completedByEmployee.set(String(task.assignee), row); }
    const rows = employees.map(employee => { const employeeKey = String(employee._id); const availableWeeklyHours = scheduleHours.get(employeeKey) || 0; const availableWindowHours = scheduledWindowHours.get(employeeKey) || 0; const assignedHours = taskHours.get(employeeKey) || 0; const completed = completedByEmployee.get(employeeKey) || { completed: 0, estimatedHours: 0, actualHours: 0, onTime: 0 }; return { employeeId: employee._id, employeeName: `${employee.firstName || ''} ${employee.lastName || ''}`.trim(), scheduledWeeklyHours: Math.round(availableWeeklyHours * 100) / 100, scheduledHoursInWindow: Math.round(availableWindowHours * 100) / 100, assignedTaskHours: Math.round(assignedHours * 100) / 100, utilizationPercent: availableWindowHours ? Math.round(assignedHours / availableWindowHours * 10000) / 100 : null, taskCount: tasks.filter(task => String(task.assignee) === employeeKey).length, completedTasksInPriorWindow: completed.completed, completedOnTime: completed.onTime, completedEstimatedHours: Math.round(completed.estimatedHours * 100) / 100, completedActualHours: Math.round(completed.actualHours * 100) / 100, staffingSignal: !availableWeeklyHours ? 'schedule_missing' : assignedHours > availableWindowHours ? 'over_capacity' : assignedHours < availableWindowHours * 0.5 ? 'under_allocated' : 'balanced' }; });
    const completedTotal = [...completedByEmployee.values()].reduce((sum, row) => sum + row.completed, 0);
    return { type: 'calculation', period: { start, end, completedWindowStart: completedStart, completedWindowEnd: start, timezone }, employees: rows, openTasks: tasks.length, completedTasksInPriorWindow: completedTotal, completionOnTimeRatePercent: completedTotal ? Math.round([...completedByEmployee.values()].reduce((sum, row) => sum + row.onTime, 0) / completedTotal * 10000) / 100 : null, completedEstimatedHours: Math.round([...completedByEmployee.values()].reduce((sum, row) => sum + row.estimatedHours, 0) * 100) / 100, completedActualHours: Math.round([...completedByEmployee.values()].reduce((sum, row) => sum + row.actualHours, 0) * 100) / 100, totals: { overCapacity: rows.filter(row => row.staffingSignal === 'over_capacity').length, missingSchedules: rows.filter(row => row.staffingSignal === 'schedule_missing').length, underAllocated: rows.filter(row => row.staffingSignal === 'under_allocated').length }, recommendations: rows.filter(row => row.staffingSignal !== 'balanced').map(row => ({ employeeId: row.employeeId, signal: row.staffingSignal, action: row.staffingSignal === 'over_capacity' ? 'Redistribute tasks or approve additional staffing.' : row.staffingSignal === 'schedule_missing' ? 'Configure an employee schedule before interpreting utilization.' : 'Review workload allocation and planned duties.' })), note: 'Capacity counts scheduled shifts that fall within the selected horizon, respects each schedule active date range, and uses the company timezone. Completion metrics describe recorded tasks in a prior matching-duration window; they are not proof of productivity or performance.' };
}

function calculateScheduledCapacityHours(schedules, start, end, timeZone = 'UTC') {
    const weekdayIndex = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    let formatter;
    try { formatter = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit' }); }
    catch (_) { formatter = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit' }); timeZone = 'UTC'; }
    const localDateKey = value => {
        const parts = formatter.formatToParts(new Date(value)).reduce((out, part) => { if (part.type !== 'literal') out[part.type] = part.value; return out; }, {});
        return `${parts.year}-${parts.month}-${parts.day}`;
    };
    const zonedShiftInstant = (year, month, day, hour, minute) => {
        const target = Date.UTC(year, month - 1, day, hour, minute); let instant = target;
        for (let attempt = 0; attempt < 3; attempt++) {
            const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(instant)).reduce((out, part) => { if (part.type !== 'literal') out[part.type] = Number(part.value); return out; }, {});
            const represented = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute); const delta = target - represented; if (!delta) break; instant += delta;
        }
        return new Date(instant);
    };
    const hoursByEmployee = new Map();
    const cursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate(), 12));
    while (cursor < end) {
        const parts = formatter.formatToParts(cursor).reduce((out, part) => { if (part.type !== 'literal') out[part.type] = part.value; return out; }, {});
        const weekday = weekdayIndex[parts.weekday]; const year = Number(parts.year); const month = Number(parts.month); const day = Number(parts.day);
        const dayKey = `${parts.year}-${parts.month}-${parts.day}`;
        const shiftsByEmployee = new Map();
        for (const schedule of schedules) {
            if (Number(schedule.weekday) !== weekday) continue;
            const activeFromKey = schedule.activeFrom ? localDateKey(schedule.activeFrom) : null;
            const activeUntilKey = schedule.activeUntil ? localDateKey(schedule.activeUntil) : null;
            if (activeFromKey && dayKey < activeFromKey) continue;
            if (activeUntilKey && dayKey > activeUntilKey) continue;
            const [startHour, startMinute] = String(schedule.startTime).split(':').map(Number); const [endHour, endMinute] = String(schedule.endTime).split(':').map(Number);
            if (endHour * 60 + endMinute <= startHour * 60 + startMinute) continue;
            const shiftStart = zonedShiftInstant(year, month, day, startHour, startMinute); const shiftEnd = zonedShiftInstant(year, month, day, endHour, endMinute);
            const clippedStart = Math.max(start.getTime(), shiftStart.getTime()); const clippedEnd = Math.min(end.getTime(), shiftEnd.getTime());
            if (clippedEnd <= clippedStart) continue;
            const key = String(schedule.employee); const shifts = shiftsByEmployee.get(key) || []; shifts.push([clippedStart, clippedEnd]); shiftsByEmployee.set(key, shifts);
        }
        for (const [employee, shifts] of shiftsByEmployee) {
            shifts.sort((a, b) => a[0] - b[0]); let total = 0; let [rangeStart, rangeEnd] = shifts[0];
            for (const [nextStart, nextEnd] of shifts.slice(1)) { if (nextStart <= rangeEnd) rangeEnd = Math.max(rangeEnd, nextEnd); else { total += rangeEnd - rangeStart; rangeStart = nextStart; rangeEnd = nextEnd; } }
            total += rangeEnd - rangeStart; hoursByEmployee.set(employee, (hoursByEmployee.get(employee) || 0) + total / 3600000);
        }
        cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return hoursByEmployee;
}

function calculateWeeklyScheduleHours(schedules, asOf = new Date(), timeZone = 'UTC') {
    const weekdayIndex = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    let formatter;
    try { formatter = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit' }); }
    catch (_) { formatter = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit' }); }
    const partsFor = value => formatter.formatToParts(new Date(value)).reduce((out, part) => { if (part.type !== 'literal') out[part.type] = part.value; return out; }, {});
    const localDateKey = value => { const parts = partsFor(value); return `${parts.year}-${parts.month}-${parts.day}`; };
    const asOfKey = localDateKey(asOf); const groups = new Map();
    for (const schedule of schedules) {
        if ((schedule.activeFrom && localDateKey(schedule.activeFrom) > asOfKey) || (schedule.activeUntil && localDateKey(schedule.activeUntil) < asOfKey)) continue;
        const [startHour, startMinute] = String(schedule.startTime).split(':').map(Number); const [endHour, endMinute] = String(schedule.endTime).split(':').map(Number);
        const from = startHour * 60 + startMinute; const to = endHour * 60 + endMinute;
        if (to <= from) continue;
        const key = `${schedule.employee}:${Number(schedule.weekday)}`; const intervals = groups.get(key) || []; intervals.push([from, to]); groups.set(key, intervals);
    }
    const hours = new Map();
    for (const [key, intervals] of groups) {
        const employeeId = key.slice(0, key.lastIndexOf(':')); intervals.sort((a, b) => a[0] - b[0]); let total = 0; let [from, to] = intervals[0];
        for (const [nextFrom, nextTo] of intervals.slice(1)) { if (nextFrom <= to) to = Math.max(to, nextTo); else { total += to - from; from = nextFrom; to = nextTo; } }
        total += to - from; hours.set(employeeId, (hours.get(employeeId) || 0) + total / 60);
    }
    return hours;
}

module.exports = { workforce, attendanceSalaryRecommendations, customers, suppliers, payrollWorkforce, workloadAnalysis, calculateScheduledCapacityHours, calculateWeeklyScheduleHours };
