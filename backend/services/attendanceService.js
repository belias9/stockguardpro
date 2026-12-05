/**
 * Attendance Service
 * Clock in/out with biometric verification.
 */
const Attendance = require('../models/Attendance');
const User = require('../models/User');
const Device = require('../models/Device');
const Company = require('../models/company');
const auditHelper = require('../utils/auditHelper');
const LeaveRequest = require('../models/LeaveRequest');

function distanceMeters(a, b) {
    const earth = 6371000;
    const r = Math.PI / 180;
    const dLat = (b.latitude - a.latitude) * r;
    const dLng = (b.longitude - a.longitude) * r;
    const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * r) * Math.cos(b.latitude * r) * Math.sin(dLng / 2) ** 2;
    return earth * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}

function phoneAttendanceData(req, data, company) {
    const location = data.location || (data.latitude !== undefined ? { latitude: data.latitude, longitude: data.longitude } : null);
    const configured = company.settings?.attendance || {};
    if (configured.method === 'biometric') throw { status: 403, message: 'Phone attendance is disabled; use the configured biometric device' };
    const lat = Number(location?.latitude), lng = Number(location?.longitude);
    const hasFence = Number.isFinite(configured.latitude) && Number.isFinite(configured.longitude);
    if ((configured.requireLocation || hasFence) && (!Number.isFinite(lat) || !Number.isFinite(lng))) throw { status: 400, message: 'Location permission is required to clock in or out' };
    if (Number.isFinite(lat) && Number.isFinite(lng) && hasFence) {
        const distance = distanceMeters({ latitude: configured.latitude, longitude: configured.longitude }, { latitude: lat, longitude: lng });
        if (distance > (configured.radiusMeters || 150)) throw { status: 403, message: `You are outside the attendance location (${Math.round(distance)}m away)` };
    }
    const deviceKey = String(data.deviceKey || req.get('x-device-key') || '').trim().slice(0, 160);
    if (configured.blockSharedPhone && !deviceKey) throw { status: 400, message: 'This company requires a device key for phone attendance' };
    return { location: Number.isFinite(lat) && Number.isFinite(lng) ? { latitude: lat, longitude: lng } : null, deviceKey };
}

async function preventSharedPhone(req, company, today, employeeId, deviceKey) {
    if (!company.settings?.attendance?.blockSharedPhone || !deviceKey) return;
    const reused = await Attendance.findOne({ company: company._id, date: today, employee: { $ne: employeeId }, $or: [{ 'clockIn.deviceKey': deviceKey }, { 'clockOut.deviceKey': deviceKey }] }).select('+clockIn.deviceKey +clockOut.deviceKey employee');
    if (reused) {
        await auditHelper.log(req, { action: 'ATTENDANCE_SHARED_PHONE_BLOCKED', entityType: 'Attendance', entityId: reused._id, entityName: 'Shared phone attendance attempt', company: company._id, branch: req.attendanceBranch || req.user.branch });
        throw { status: 409, message: 'This phone has already recorded another employee today. Use your own phone.' };
    }
}

function canSelfAttend(req, user) {
    if (user.role === 'employee') return true;
    return user.role === 'employer' && !!req.passkeyVerified && !!req.attendanceDevice && !!req.attendanceBranch;
}

// ============================================================
// Clock in (public — requires device key)
// ============================================================
async function clockIn(req, data) {
    const employeeId = req.user?._id;
    const companyId = req.user?.company;
    const deviceId = req.attendanceDevice?.deviceId || 'WEB_SESSION';
    const method = req.passkeyVerified ? 'passkey' : 'web';
    if (!employeeId || !companyId) throw { status: 401, message: 'Sign in to record attendance' };

    // Find employee
    const employee = await User.findOne({
        _id: employeeId,
        company: companyId,
        isActive: true,
        accountClosed: false
    });
    if (!employee) throw { status: 404, message: 'Employee not found or inactive' };

    if (!canSelfAttend(req, employee)) throw { status: 403, message: 'Employer attendance requires an enrolled shared-phone passkey and configured branch' };

    // Get company settings
    const company = await Company.findById(companyId);
    const expectedStart = company.settings?.workingHours?.start || '08:00';
    const expectedEnd = company.settings?.workingHours?.end || '17:00';
    const phoneData = method === 'web' ? phoneAttendanceData(req, data, company) : { location: null, deviceKey: null };

    // Today's date
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    // Check existing
    let attendance = await Attendance.findOne({
        employee: employeeId,
        date: today
    });

    if (attendance && attendance.clockIn?.time) {
        throw { status: 400, message: 'Already clocked in today' };
    }
    if (attendance && req.attendanceBranch && String(attendance.branch) !== String(req.attendanceBranch)) throw { status: 409, message: 'Attendance was already created under a different branch today' };

    if (!attendance) {
        attendance = new Attendance({
            company: companyId,
            branch: req.attendanceBranch || employee.branch,
            employee: employeeId,
            date: today
        });
    }
    await preventSharedPhone(req, company, today, employeeId, phoneData.deviceKey);

    attendance.recordClockIn({
        deviceId,
        deviceRef: req.attendanceDevice?._id || null,
        fingerprintVerified: false,
        faceVerified: false,
        ipAddress: req.ip,
        deviceKey: phoneData.deviceKey,
        location: phoneData.location,
        method,
        expectedStart
    });

    if (employee.role === 'employee') {
        const permission = await LeaveRequest.findOne({ company: companyId, employee: employeeId, requestType: 'late_permission', status: 'approved', startDate: { $lte: today }, endDate: { $gte: today } }).sort({ decisionAt: -1 });
        if (permission) {
            const [allowedHour, allowedMinute] = permission.expectedArrivalTime.split(':').map(Number);
            const allowedUntil = new Date(today); allowedUntil.setHours(allowedHour, allowedMinute, 0, 0);
            if (new Date() <= allowedUntil) {
                attendance.latePermission = { request: permission._id, allowedUntil: permission.expectedArrivalTime, usedAt: new Date() };
                attendance.status = 'present';
            }
        }
    }

    await attendance.save();

    await auditHelper.log(req, {
        action: 'ATTENDANCE_CLOCK_IN',
        entityType: 'Attendance',
        entityId: attendance._id,
        entityName: `${employee.firstName} ${employee.lastName}`,
        company: companyId,
        branch: req.attendanceBranch || employee.branch
    });

    return {
        attendance: attendance.toPublicJSON(),
            message: attendance.latePermission?.request
                ? `Your approved late arrival until ${attendance.latePermission.allowedUntil} was recorded`
                : attendance.status === 'late'
            ? `You are ${attendance.workingHours.lateMinutes} minutes late`
            : 'Clocked in successfully'
    };
}

// ============================================================
// Clock out (public — requires device key)
// ============================================================
async function clockOut(req, data) {
    const employeeId = req.user?._id;
    const companyId = req.user?.company;
    const deviceId = req.attendanceDevice?.deviceId || 'WEB_SESSION';
    const method = req.passkeyVerified ? 'passkey' : 'web';
    if (!employeeId || !companyId) throw { status: 401, message: 'Sign in to record attendance' };

    const employee = await User.findOne({
        _id: employeeId,
        company: companyId,
        isActive: true
    });
    if (!employee) throw { status: 404, message: 'Employee not found' };

    if (!canSelfAttend(req, employee)) throw { status: 403, message: 'Employer attendance requires an enrolled shared-phone passkey and configured branch' };

    const company = await Company.findById(companyId);
    const expectedEnd = company.settings?.workingHours?.end || '17:00';
    const phoneData = method === 'web' ? phoneAttendanceData(req, data, company) : { location: null, deviceKey: null };

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const attendance = await Attendance.findOne({
        employee: employeeId,
        date: today
    });
    if (!attendance) throw { status: 400, message: 'No clock-in found for today' };
    if (req.attendanceBranch && String(attendance.branch) !== String(req.attendanceBranch)) throw { status: 409, message: 'Clock-out must be recorded at the branch where the employee clocked in' };

    if (attendance.clockOut?.time) {
        throw { status: 400, message: 'Already clocked out today' };
    }
    await preventSharedPhone(req, company, today, employeeId, phoneData.deviceKey);

    attendance.recordClockOut({
        deviceId,
        deviceRef: req.attendanceDevice?._id || null,
        fingerprintVerified: false,
        faceVerified: false,
        ipAddress: req.ip,
        deviceKey: phoneData.deviceKey,
        location: phoneData.location,
        method,
        expectedEnd
    });

    await attendance.save();

    await auditHelper.log(req, {
        action: 'ATTENDANCE_CLOCK_OUT',
        entityType: 'Attendance',
        entityId: attendance._id,
        entityName: `${employee.firstName} ${employee.lastName}`,
        company: companyId,
        branch: req.attendanceBranch || employee.branch
    });

    return {
        attendance: attendance.toPublicJSON(),
        message: attendance.workingHours.earlyDepartureMinutes > 0
            ? `Early departure by ${attendance.workingHours.earlyDepartureMinutes} minutes`
            : 'Clocked out successfully'
    };
}

// ============================================================
// Get today's attendance (Employer/Manager)
// ============================================================
async function getToday(req) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);

    const query = {
        company: req.user.company,
        date: { $gte: today, $lt: tomorrow }
    };

    if (req.user.role !== 'employer') query.branch = req.user.branch;
    else if (req.branch) query.branch = req.branch;

    const attendances = await Attendance.find(query)
        .populate('employee', 'firstName lastName employeeId role')
        .populate('branch', 'name code');
    const employerAttendance = attendances.filter(a => a.employee?.role === 'employer');
    const employeeAttendances = attendances.filter(a => a.employee?.role === 'employee');

    // Get all active employees
    const employeeQuery = {
        company: req.user.company,
        role: 'employee',
        isActive: true,
        accountClosed: false
    };
    if (req.user.role !== 'employer') employeeQuery.branch = req.user.branch;
    else if (req.branch) employeeQuery.branch = req.branch;

    const allEmployees = await User.find(employeeQuery).select('firstName lastName employeeId');

    const presentIds = employeeAttendances.filter(a => a.status === 'present' || a.status === 'late').map(a => a.employee?._id.toString());
    const notYetClocked = allEmployees.filter(e => !presentIds.includes(e._id.toString()));

    return {
        present: employeeAttendances.filter(a => a.status === 'present'),
        late: employeeAttendances.filter(a => a.status === 'late'),
        absent: employeeAttendances.filter(a => a.status === 'absent'),
        onLeave: employeeAttendances.filter(a => a.status === 'on_leave'),
        earlyDeparture: employeeAttendances.filter(a => a.status === 'early_departure'),
        employerAttendance,
        notYetClocked,
        totalEmployees: allEmployees.length
    };
}

// ============================================================
// Get employee attendance history
// ============================================================
async function getEmployeeAttendance(req, employeeId, query) {
    const { month, year } = query;

    // Self or employer/manager only
    if (req.user.role === 'employee' && req.user._id.toString() !== employeeId) {
        throw { status: 403, message: 'Not authorized' };
    }

    // Verify employee
    const employee = await User.findOne({ _id: employeeId, company: req.user.company });
    if (!employee) throw { status: 404, message: 'Employee not found' };
    if (req.user.role !== 'employer' && String(employee.branch) !== String(req.user.branch)) {
        throw { status: 403, message: 'You can only view attendance in your branch' };
    }
    if (req.user.role === 'employer' && req.branch && String(employee.branch) !== String(req.branch)) {
        throw { status: 403, message: 'Employee is outside the selected branch' };
    }

    let dateQuery = {};
    if (month && year) {
        const start = new Date(parseInt(year), parseInt(month) - 1, 1);
        const end = new Date(parseInt(year), parseInt(month), 0, 23, 59, 59);
        dateQuery = { $gte: start, $lte: end };
    }

    const attendances = await Attendance.find({
        employee: employeeId,
        company: req.user.company,
        ...(Object.keys(dateQuery).length > 0 && { date: dateQuery })
    }).sort({ date: -1 });

    const summary = {
        totalDays: attendances.length,
        present: attendances.filter(a => a.status === 'present').length,
        absent: attendances.filter(a => a.status === 'absent').length,
        late: attendances.filter(a => a.status === 'late').length,
        onLeave: attendances.filter(a => a.status === 'on_leave').length,
        halfDay: attendances.filter(a => a.status === 'half_day').length,
        earlyDeparture: attendances.filter(a => a.status === 'early_departure').length,
        totalWorkingHours: attendances.reduce((s, a) => s + (a.workingHours.totalHours || 0), 0),
        totalLateMinutes: attendances.reduce((s, a) => s + (a.workingHours.lateMinutes || 0), 0)
    };

    return {
        attendances: attendances.map(a => a.toPublicJSON()),
        summary
    };
}

// ============================================================
// Submit absence reason (employee — self)
// ============================================================
async function submitAbsenceReason(req, data) {
    const { date, reason, documentUrl } = data;
    if (!date || !reason) {
        throw { status: 400, message: 'Date and reason required' };
    }

    const attendanceDate = new Date(date);
    attendanceDate.setHours(0, 0, 0, 0);

    let attendance = await Attendance.findOne({
        employee: req.user._id,
        date: attendanceDate
    });

    if (!attendance) {
        attendance = new Attendance({
            company: req.user.company,
            branch: req.user.branch,
            employee: req.user._id,
            date: attendanceDate,
            status: 'absent'
        });
    }

    attendance.absenceReason = {
        reason,
        documentUrl: documentUrl || '',
        submittedAt: new Date(),
        reviewStatus: 'pending'
    };

    await attendance.save();

    return attendance.toPublicJSON();
}

// ============================================================
// Auto-mark absent (cron — runs at 23:59)
// ============================================================
async function autoMarkAbsent() {
    const logger = require('../utils/logger');
    try {
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const tomorrow = new Date(today);
        tomorrow.setDate(tomorrow.getDate() + 1);

        const companies = await Company.find({ isActive: true });
        let marked = 0;

        for (const company of companies) {
            const employees = await User.find({
                company: company._id,
                role: 'employee',
                isActive: true,
                accountClosed: false
            });

            for (const employee of employees) {
                const existing = await Attendance.findOne({
                    employee: employee._id,
                    date: { $gte: today, $lt: tomorrow }
                });

                if (!existing) {
                    await Attendance.create({
                        company: company._id,
                        branch: employee.branch,
                        employee: employee._id,
                        date: today,
                        status: 'absent'
                    });
                    marked++;
                } else if (!existing.clockIn?.time && existing.status !== 'on_leave') {
                    existing.status = 'absent';
                    await existing.save();
                    marked++;
                }
            }
        }

        logger.info(`[Attendance] Auto-marked ${marked} employees as absent`);
        return { marked };
    } catch (err) {
        logger.error('[Attendance] Auto-mark failed:', err.message);
        throw err;
    }
}
async function setAttendanceDevice(req, employeeId) {
    const Device = require('../models/Device');
    const User = require('../models/User');
    const crypto = require('crypto');

    if (req.user.role !== 'employer') throw { status: 403, message: 'Employer only' };

    const employee = await User.findOne({ _id: employeeId, company: req.user.company, role: 'employee', isActive: true, accountClosed: false });
    if (!employee) throw { status: 404, message: 'Employee not found' };

    // Attendance station selection is company-wide and exclusive. Reuse the
    // employee's registered station when possible so changing stations does
    // not create orphaned devices or invalidate its kiosk URL unnecessarily.
    await Device.updateMany({ company: req.user.company, isSharedAttendance: true, isActive: true }, {
        $set: { isActive: false, deactivatedAt: new Date(), deactivatedBy: req.user._id, connectionStatus: 'offline' }
    });
    const deviceId = 'EMP_' + employee._id.toString();
    let device = await Device.findOne({ company: req.user.company, deviceId, type: 'phone' }).select('+apiKey');
    let rawKey = null;
    if (device) {
        device.isActive = true;
        device.isSharedAttendance = true;
        device.branch = employee.branch;
        device.attendanceBranches = [employee.branch];
        device.assignedTo = employee._id;
        device.deactivatedAt = null;
        device.deactivatedBy = null;
        device.connectionStatus = 'not_configured';
        await device.save();
    } else {
        rawKey = Device.generateApiKey();
        device = await Device.create({ company: req.user.company, branch: employee.branch, attendanceBranches: [employee.branch], isSharedAttendance: true, name: `${employee.firstName} ${employee.lastName}'s Device`, deviceId, type: 'phone', apiKey: rawKey, assignedTo: employee._id, registeredBy: req.user._id, supportedModalities: ['passkey'], connectionType: 'browser' });
    }

    return { device: device.toPublicJSON(), ...(rawKey ? { apiKey: rawKey } : {}) };
}
module.exports = {
    clockIn,
    clockOut,
    getToday,
    getEmployeeAttendance,
    submitAbsenceReason,
    autoMarkAbsent,
    setAttendanceDevice,
    canSelfAttend
};
