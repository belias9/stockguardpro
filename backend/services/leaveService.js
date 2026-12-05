const mongoose = require('mongoose');
const LeaveRequest = require('../models/LeaveRequest');
const Attendance = require('../models/Attendance');
const User = require('../models/User');
const Company = require('../models/company');
const audit = require('../utils/auditHelper');

function parseDateOnly(value, label = 'date') {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
    if (!match) throw Object.assign(new Error(`Enter a valid ${label} in YYYY-MM-DD format`), { status: 400 });
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    if (date.getFullYear() !== Number(match[1]) || date.getMonth() !== Number(match[2]) - 1 || date.getDate() !== Number(match[3])) throw Object.assign(new Error(`Enter a valid ${label}`), { status: 400 });
    return date;
}

function dateKey(date) { return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`; }
function countWorkDays(start, end, workingDays, duration) {
    if (duration === 'half_day') return dateKey(start) === dateKey(end) ? 0.5 : 0;
    const allowed = new Set((workingDays || ['Monday','Tuesday','Wednesday','Thursday','Friday']).map(day => String(day).toLowerCase()));
    let days = 0;
    for (const cursor = new Date(start); cursor <= end; cursor.setDate(cursor.getDate()+1)) {
        const weekday = cursor.toLocaleDateString('en-US', { weekday: 'long' }).toLowerCase();
        if (allowed.has(weekday)) days++;
    }
    return days;
}

function canManage(req, request) {
    if (req.user.role === 'employer') return true;
    return req.user.role === 'employee' && req.user.activeRoles?.includes('manager') && String(request.branch) === String(req.user.branch);
}

async function createRequest(req, data) {
    if (req.user.role !== 'employee') throw Object.assign(new Error('Only employees can submit leave or late-permission requests'), { status: 403 });
    const employee = await User.findOne({ _id: req.user._id, company: req.user.company, role: 'employee', isActive: true, accountClosed: false });
    if (!employee?.branch) throw Object.assign(new Error('Your account must be assigned to an active branch'), { status: 400 });
    const company = await Company.findById(req.user.company).select('settings.workingDays settings.workingHours.start');
    const type = data.requestType === 'late_permission' ? 'late_permission' : 'leave';
    const start = parseDateOnly(data.startDate, 'start date');
    const end = type === 'late_permission' ? new Date(start) : parseDateOnly(data.endDate || data.startDate, 'end date');
    // Ordinary leave must be planned in advance. A late-arrival permission is
    // also a justification for an arrival that already happened, so it may
    // be submitted for a previous date instead of being rejected as "past".
    if (type === 'leave' && start < new Date(new Date().setHours(0,0,0,0))) throw Object.assign(new Error('Leave requests cannot start in the past'), { status: 400 });
    if (end < start) throw Object.assign(new Error('End date must be on or after the start date'), { status: 400 });
    const duration = data.duration === 'half_day' && type === 'leave' ? 'half_day' : 'full_day';
    if (duration === 'half_day' && dateKey(start) !== dateKey(end)) throw Object.assign(new Error('A half-day request must be for one date'), { status: 400 });
    const dayCount = type === 'leave' ? countWorkDays(start, end, company?.settings?.workingDays, duration) : 0;
    if (type === 'leave' && dayCount < 0.5) throw Object.assign(new Error('The selected date range contains no configured working days'), { status: 400 });
    let expectedArrivalTime = null;
    if (type === 'late_permission') {
        expectedArrivalTime = String(data.expectedArrivalTime || '');
        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(expectedArrivalTime)) throw Object.assign(new Error('Enter the expected arrival time in HH:MM format'), { status: 400 });
        if (expectedArrivalTime <= (company?.settings?.workingHours?.start || '08:00')) throw Object.assign(new Error('Expected arrival must be later than the configured work start'), { status: 400 });
    }
    const overlap = await LeaveRequest.exists({ company: req.user.company, employee: employee._id, status: { $in: ['pending','approved'] }, startDate: { $lte: end }, endDate: { $gte: start } });
    if (overlap) throw Object.assign(new Error('You already have a pending or approved request covering this date'), { status: 409 });
    const leaveRequest = await LeaveRequest.create({ company: employee.company, branch: employee.branch, employee: employee._id, requestType: type, leaveType: ['annual','sick','unpaid','personal','other'].includes(data.leaveType) ? data.leaveType : 'annual', startDate: start, endDate: end, duration, dayCount, expectedArrivalTime, reason: String(data.reason || '').trim() });
    await require('./notificationService').notifyApprovalIncharge({
        company: employee.company,
        branch: employee.branch,
        recipientIds: [employee._id],
        type: 'leave_request',
        title: type === 'leave' ? 'Leave request requires approval' : 'Late-arrival request requires approval',
        message: `${employee.firstName} ${employee.lastName} submitted a ${type === 'leave' ? 'leave' : 'late-arrival'} request for ${dateKey(start)}.`,
        page: 'leave',
        entityType: 'LeaveRequest',
        entityId: leaveRequest._id
    });
    await audit.log(req, { action: type === 'leave' ? 'LEAVE_REQUESTED' : 'LATE_PERMISSION_REQUESTED', entityType: 'LeaveRequest', entityId: leaveRequest._id, entityName: `${employee.firstName} ${employee.lastName}`, changes: { after: { startDate: start, endDate: end, dayCount, expectedArrivalTime } } });
    return leaveRequest;
}

async function listRequests(req, query = {}) {
    const filter = { company: req.user.company };
    if (req.user.role === 'employee' && !req.user.activeRoles?.includes('manager')) filter.employee = req.user._id;
    else if (req.user.role !== 'employer') filter.branch = req.user.branch;
    else if (req.branch) filter.branch = req.branch;
    if (query.status && ['pending','approved','denied','cancelled'].includes(query.status)) filter.status = query.status;
    if (query.type && ['leave','late_permission'].includes(query.type)) filter.requestType = query.type;
    const limit = Math.min(100, Math.max(1, Number.parseInt(query.limit, 10) || 50));
    const requests = await LeaveRequest.find(filter).populate('employee','firstName lastName employeeId activeRoles').populate('branch','name code').populate('decisionBy','firstName lastName').sort({ createdAt: -1 }).limit(limit).lean();
    return { requests };
}

async function decideRequest(req, id, decision, note = '') {
    if (!mongoose.isValidObjectId(id)) throw Object.assign(new Error('Invalid leave request ID'), { status: 400 });
    if (!['approved','denied'].includes(decision)) throw Object.assign(new Error('Decision must be approved or denied'), { status: 400 });
    const request = await LeaveRequest.findOne({ _id: id, company: req.user.company, status: { $in: req.user.role === 'employer' && decision === 'denied' ? ['pending', 'approved'] : ['pending'] } });
    if (!request) throw Object.assign(new Error('Pending leave request not found'), { status: 404 });
    if (!canManage(req, request)) throw Object.assign(new Error('Only your Employer or an authorized manager in this branch can review this request'), { status: 403 });
    if (String(request.employee) === String(req.user._id)) throw Object.assign(new Error('You cannot approve or deny your own request'), { status: 403 });
    if (decision === 'denied' && String(note).trim().length < 3) throw Object.assign(new Error('Enter a short reason when denying the request'), { status: 400 });
    if (decision === 'approved' && request.requestType === 'leave') {
        const leaveDays = [];
        const company = await Company.findById(request.company).select('settings.workingDays');
        const allowed = new Set((company?.settings?.workingDays || []).map(day => day.toLowerCase()));
        for (const date = new Date(request.startDate); date <= request.endDate; date.setDate(date.getDate()+1)) {
            if (request.duration === 'half_day' || allowed.has(date.toLocaleDateString('en-US',{weekday:'long'}).toLowerCase())) leaveDays.push(new Date(date));
        }
        const conflicts = await Attendance.find({ company: request.company, employee: request.employee, date: { $in: leaveDays }, 'clockIn.time': { $ne: null } }).select('date').lean();
        if (conflicts.length) throw Object.assign(new Error('Attendance already exists for one or more requested leave dates; review the request before deciding'), { status: 409 });
        for (const date of leaveDays) {
            await Attendance.updateOne({ company: request.company, employee: request.employee, date }, { $set: { company: request.company, branch: request.branch, employee: request.employee, date, status: 'on_leave', notes: `Approved leave request ${request._id}` } }, { upsert: true, runValidators: true });
        }
    }
    if (decision === 'denied' && request.status === 'approved' && req.user.role === 'employer' && request.requestType === 'leave') {
        await Attendance.deleteMany({ company: request.company, employee: request.employee, notes: `Approved leave request ${request._id}` });
    }
    request.status = decision; request.decisionBy = req.user._id; request.decisionAt = new Date(); request.decisionNote = String(note || '').trim().slice(0,1000);
    await request.save();
    await require('./notificationService').resolveNotifications({ company: request.company, entityType: 'LeaveRequest', entityId: request._id });
    await audit.log(req, { action: decision === 'approved' ? 'LEAVE_REQUEST_APPROVED' : 'LEAVE_REQUEST_DENIED', entityType: 'LeaveRequest', entityId: request._id, entityName: String(request.employee), changes: { after: { status: decision, note: request.decisionNote } } });
    return request;
}

async function cancelRequest(req, id) {
    const request = await LeaveRequest.findOne({ _id: id, company: req.user.company, employee: req.user._id, status: 'pending' });
    if (!request) throw Object.assign(new Error('Your pending request was not found'), { status: 404 });
    request.status = 'cancelled'; await request.save();
    await require('./notificationService').resolveNotifications({ company: request.company, entityType: 'LeaveRequest', entityId: request._id });
    await audit.log(req, { action: 'LEAVE_REQUEST_CANCELLED', entityType: 'LeaveRequest', entityId: request._id, entityName: String(request.employee) });
    return request;
}

module.exports = { parseDateOnly, countWorkDays, createRequest, listRequests, decideRequest, cancelRequest };
