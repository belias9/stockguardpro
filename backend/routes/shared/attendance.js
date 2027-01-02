const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const { protect, authorize, authorizeFunction, denySensitiveLocalEmployeeAccess } = require('../../middleware/auth');
const attendanceService = require('../../services/attendanceService');
const Device = require('../../models/Device');
const User = require('../../models/User');
const Attendance = require('../../models/Attendance');
const Company = require('../../models/company');
const BiometricEvent = require('../../models/BiometricEvent');
const BiometricEnrollment = require('../../models/BiometricEnrollment');
const webauthn = require('@simplewebauthn/server');

const webauthnConfig = req => {
    const origin = process.env.WEBAUTHN_ORIGIN || (process.env.NODE_ENV === 'production' ? process.env.CLIENT_URL : (req.get('origin') || process.env.CLIENT_URL));
    if (!origin) throw { status: 503, message: 'Configure WEBAUTHN_ORIGIN before passkey enrollment' };
    const parsed = new URL(origin);
    if (process.env.NODE_ENV === 'production' && parsed.protocol !== 'https:') throw { status: 503, message: 'Passkeys require HTTPS in production' };
    return { origin: parsed.origin, rpID: process.env.WEBAUTHN_RP_ID || parsed.hostname };
};
const validate = (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ success: false, error: errors.array()[0].msg });
    next();
};

async function buildRegistrationOptions(user, { rpName, rpID, existing = [], residentKey = 'discouraged' }) {
    const stableName = String(user.employeeId || user.email || user._id || '').trim();
    const displayName = String([user.firstName, user.lastName].filter(Boolean).join(' ').trim() || user.email || user.employeeId || user._id || '').trim();
    if (!stableName || !displayName) throw { status: 400, message: 'This account is missing a usable sign-in name. Ask the Employer to update the employee account.' };
    const options = await webauthn.generateRegistrationOptions({
        rpName, rpID, userID: Buffer.from(String(user._id)), userName: stableName,
        userDisplayName: displayName, attestationType: 'none',
        authenticatorSelection: { residentKey, userVerification: 'required' },
        excludeCredentials: existing.map(key => ({ id: key.credentialId, transports: key.transports }))
    });
    // Keep the browser-required entity strings present even when legacy account
    // records contain blank names or email values.
    // WebAuthn browsers require all three PublicKeyCredentialUserEntity
    // members. Keep this defensive normalization for older server builds and
    // legacy account records, where the library may omit an empty field.
    options.user = {
        id: options.user?.id || Buffer.from(String(user._id)).toString('base64url'),
        name: String(options.user?.name || stableName),
        displayName: String(options.user?.displayName || displayName)
    };
    return options;
}

router.post('/passkeys/shared/register/options', protect, authorize('employer'), [body('employeeId').trim().notEmpty(), body('deviceId').notEmpty()], validate, async (req, res, next) => {
    try {
        const [employee, device] = await Promise.all([
            User.findOne({ employeeId: String(req.body.employeeId).trim().toUpperCase(), company: req.user.company, role: 'employee', isActive: true, accountClosed: false }).select('+passkeyChallenge +passkeyChallengePurpose +passkeyChallengeContext +passkeyChallengeExpiresAt passkeys'),
            Device.findOne({ company: req.user.company, deviceId: req.body.deviceId, type: 'phone', isSharedAttendance: true, isActive: true })
        ]);
        if (!employee) return res.status(404).json({ success: false, error: 'Active employee not found' });
        if (!device) return res.status(404).json({ success: false, error: 'Active shared attendance phone not found' });
        const branches = (device.attendanceBranches?.length ? device.attendanceBranches : [device.branch]).filter(Boolean).map(String);
        if (!branches.includes(String(employee.branch))) return res.status(403).json({ success: false, error: 'This shared phone is not enabled for the employee branch' });
        const existing = employee.passkeys.filter(k => String(k.attendanceDevice) === String(device._id));
        if (existing.length >= 3) return res.status(400).json({ success: false, error: 'This employee already has the maximum of three credentials on this phone' });
        const { rpID } = webauthnConfig(req);
        const options = await buildRegistrationOptions(employee, { rpName: 'StockGuardPro Attendance', rpID, existing });
        employee.passkeyChallenge = options.challenge; employee.passkeyChallengePurpose = 'shared_register'; employee.passkeyChallengeContext = String(device._id); employee.passkeyChallengeExpiresAt = new Date(Date.now() + 5 * 60 * 1000); await employee.save();
        res.json({ success: true, options, employee: { employeeId: employee.employeeId, name: employee.fullName }, device: { name: device.name, deviceId: device.deviceId } });
    } catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.post('/passkeys/shared/register/verify', protect, authorize('employer'), [body('employeeId').trim().notEmpty(), body('deviceId').notEmpty(), body('credential').isObject()], validate, async (req, res, next) => {
    try {
        const [employee, device] = await Promise.all([
            User.findOne({ employeeId: String(req.body.employeeId).trim().toUpperCase(), company: req.user.company, role: 'employee', isActive: true }).select('+passkeyChallenge +passkeyChallengePurpose +passkeyChallengeContext +passkeyChallengeExpiresAt passkeys'),
            Device.findOne({ company: req.user.company, deviceId: req.body.deviceId, type: 'phone', isSharedAttendance: true, isActive: true })
        ]);
        if (!employee || !device) return res.status(404).json({ success: false, error: 'Employee or shared attendance phone not found' });
        if (!employee.passkeyChallenge || employee.passkeyChallengePurpose !== 'shared_register' || employee.passkeyChallengeContext !== String(device._id) || employee.passkeyChallengeExpiresAt < new Date()) return res.status(400).json({ success: false, error: 'Enrollment expired; start it again on the shared phone' });
        const branches = (device.attendanceBranches?.length ? device.attendanceBranches : [device.branch]).filter(Boolean).map(String);
        if (!branches.includes(String(employee.branch))) return res.status(403).json({ success: false, error: 'This shared phone is not enabled for the employee branch' });
        const { origin, rpID } = webauthnConfig(req);
        const verification = await webauthn.verifyRegistrationResponse({ response: req.body.credential, expectedChallenge: employee.passkeyChallenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true });
        if (!verification.verified || !verification.registrationInfo?.userVerified) return res.status(400).json({ success: false, error: 'Device verification failed' });
        const credential = verification.registrationInfo.credential;
        if (await User.exists({ 'passkeys.credentialId': credential.id })) return res.status(409).json({ success: false, error: 'This authenticator credential is already registered' });
        employee.passkeys.push({ credentialId: credential.id, publicKey: Buffer.from(credential.publicKey).toString('base64url'), counter: credential.counter, transports: credential.transports || [], deviceType: verification.registrationInfo.credentialDeviceType, backedUp: verification.registrationInfo.credentialBackedUp, attendanceDevice: device._id, enrollmentMode: 'shared_phone' });
        employee.passkeyChallenge = undefined; employee.passkeyChallengePurpose = null; employee.passkeyChallengeContext = null; employee.passkeyChallengeExpiresAt = null; await employee.save();
        await require('../../utils/auditHelper').log(req, { action: 'SHARED_ATTENDANCE_PASSKEY_ENROLLED', entityType: 'User', entityId: employee._id, entityName: employee.fullName, changes: { after: { deviceId: device.deviceId } } });
        res.json({ success: true, message: 'Employee credential registered on this shared phone. The phone verifies its local user; it does not tell StockGuardPro whose fingerprint was used.' });
    } catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

// The Employer may also enroll their own attendance credential on the selected
// shared phone. Enrollment is started while signed in as the Employer on that phone.
router.post('/passkeys/shared/register-self/options', protect, authorize('employer'), [body('deviceId').notEmpty()], validate, async (req, res, next) => {
    try {
        const [user, device] = await Promise.all([
            User.findOne({ _id: req.user._id, company: req.user.company, role: 'employer', isActive: true }).select('+passkeyChallenge +passkeyChallengePurpose +passkeyChallengeContext +passkeyChallengeExpiresAt passkeys'),
            Device.findOne({ company: req.user.company, deviceId: req.body.deviceId, type: 'phone', isSharedAttendance: true, isActive: true })
        ]);
        if (!user) return res.status(404).json({ success: false, error: 'Employer account not found or inactive' });
        if (!device) return res.status(404).json({ success: false, error: 'Active shared attendance phone not found' });
        if (!device.attendanceBranches?.length) return res.status(409).json({ success: false, error: 'Select attendance branches for this phone first' });
        const existing = user.passkeys.filter(key => String(key.attendanceDevice) === String(device._id));
        const { rpID } = webauthnConfig(req);
        const options = await buildRegistrationOptions(user, { rpName: 'StockGuardPro Attendance', rpID, existing });
        user.passkeyChallenge = options.challenge; user.passkeyChallengePurpose = 'shared_register'; user.passkeyChallengeContext = String(device._id); user.passkeyChallengeExpiresAt = new Date(Date.now() + 5 * 60 * 1000); await user.save();
        res.json({ success: true, options, employer: { email: user.email, name: user.fullName }, device: { name: device.name, deviceId: device.deviceId } });
    } catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.post('/passkeys/shared/register-self/verify', protect, authorize('employer'), [body('deviceId').notEmpty(), body('credential').isObject()], validate, async (req, res, next) => {
    try {
        const [user, device] = await Promise.all([
            User.findOne({ _id: req.user._id, company: req.user.company, role: 'employer', isActive: true }).select('+passkeyChallenge +passkeyChallengePurpose +passkeyChallengeContext +passkeyChallengeExpiresAt passkeys'),
            Device.findOne({ company: req.user.company, deviceId: req.body.deviceId, type: 'phone', isSharedAttendance: true, isActive: true })
        ]);
        if (!user || !device) return res.status(404).json({ success: false, error: 'Employer account or shared attendance phone not found' });
        if (!user.passkeyChallenge || user.passkeyChallengePurpose !== 'shared_register' || user.passkeyChallengeContext !== String(device._id) || user.passkeyChallengeExpiresAt < new Date()) return res.status(400).json({ success: false, error: 'Employer enrollment expired; start it again on the shared phone' });
        const { origin, rpID } = webauthnConfig(req);
        const verification = await webauthn.verifyRegistrationResponse({ response: req.body.credential, expectedChallenge: user.passkeyChallenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true });
        if (!verification.verified || !verification.registrationInfo?.userVerified) return res.status(400).json({ success: false, error: 'Phone verification failed' });
        const credential = verification.registrationInfo.credential;
        if (await User.exists({ 'passkeys.credentialId': credential.id })) return res.status(409).json({ success: false, error: 'This authenticator credential is already registered' });
        user.passkeys.push({ credentialId: credential.id, publicKey: Buffer.from(credential.publicKey).toString('base64url'), counter: credential.counter, transports: credential.transports || [], deviceType: verification.registrationInfo.credentialDeviceType, backedUp: verification.registrationInfo.credentialBackedUp, attendanceDevice: device._id, enrollmentMode: 'shared_phone' });
        user.passkeyChallenge = undefined; user.passkeyChallengePurpose = null; user.passkeyChallengeContext = null; user.passkeyChallengeExpiresAt = null; await user.save();
        await require('../../utils/auditHelper').log(req, { action: 'EMPLOYER_ATTENDANCE_PASSKEY_ENROLLED', entityType: 'User', entityId: user._id, entityName: user.fullName, changes: { after: { deviceId: device.deviceId } } });
        res.json({ success: true, message: 'Employer attendance passkey registered on this shared phone.' });
    } catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.get('/kiosk/:deviceId', async (req, res, next) => {
    try {
        const device = await Device.findOne({ deviceId: req.params.deviceId, type: 'phone', isSharedAttendance: true, isActive: true }).populate('attendanceBranches', 'name code').lean();
        if (!device) return res.status(404).json({ success: false, error: 'Attendance phone not found or inactive' });
        res.json({ success: true, device: { deviceId: device.deviceId, name: device.name, branches: (device.attendanceBranches || []).map(branch => ({ id: branch._id, name: branch.name, code: branch.code })) } });
    } catch (err) { next(err); }
});

router.post('/kiosk/passkeys/options', [body('deviceId').notEmpty(), body('employeeId').trim().notEmpty(), body('branchId').isMongoId(), body('action').isIn(['clock_in', 'clock_out'])], validate, async (req, res, next) => {
    try {
        const device = await Device.findOne({ deviceId: req.body.deviceId, type: 'phone', isSharedAttendance: true, isActive: true });
        if (!device) return res.status(404).json({ success: false, error: 'Attendance phone is unavailable' });
        const allowedBranches = (device.attendanceBranches?.length ? device.attendanceBranches : [device.branch]).filter(Boolean).map(String);
        if (!allowedBranches.includes(String(req.body.branchId))) return res.status(403).json({ success: false, error: 'This phone is not enabled for that branch' });
        const identifier = String(req.body.employeeId).trim();
        const employee = await User.findOne({ company: device.company, isActive: true, accountClosed: false, $or: [{ role: 'employee', employeeId: identifier.toUpperCase() }, { role: 'employer', email: identifier.toLowerCase() }] }).select('+passkeyChallenge +passkeyChallengePurpose +passkeyChallengeContext +passkeyChallengeExpiresAt passkeys');
        if (!employee || !['employee', 'employer'].includes(employee.role) || !employee.passkeys.some(key => String(key.attendanceDevice) === String(device._id))) return res.status(404).json({ success: false, error: 'This account has not been registered on the attendance phone' });
        const { rpID } = webauthnConfig(req);
        const credentials = employee.passkeys.filter(key => String(key.attendanceDevice) === String(device._id));
        const options = await webauthn.generateAuthenticationOptions({ rpID, userVerification: 'required', allowCredentials: credentials.map(key => ({ id: key.credentialId, transports: key.transports })) });
        employee.passkeyChallenge = options.challenge; employee.passkeyChallengePurpose = req.body.action === 'clock_in' ? 'kiosk_clock_in' : 'kiosk_clock_out'; employee.passkeyChallengeContext = `${device._id}:${req.body.branchId}`; employee.passkeyChallengeExpiresAt = new Date(Date.now() + 5 * 60 * 1000); await employee.save();
        res.json({ success: true, options, employee: { employeeId: employee.employeeId, name: employee.fullName } });
    } catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.post('/kiosk/passkeys/verify', [body('deviceId').notEmpty(), body('employeeId').trim().notEmpty(), body('branchId').isMongoId(), body('action').isIn(['clock_in', 'clock_out']), body('credential').isObject()], validate, async (req, res, next) => {
    try {
        const device = await Device.findOne({ deviceId: req.body.deviceId, type: 'phone', isSharedAttendance: true, isActive: true });
        if (!device) return res.status(404).json({ success: false, error: 'Attendance phone is unavailable' });
        const allowedBranches = (device.attendanceBranches?.length ? device.attendanceBranches : [device.branch]).filter(Boolean).map(String);
        const identifier = String(req.body.employeeId).trim();
        const employee = await User.findOne({ company: device.company, isActive: true, accountClosed: false, $or: [{ role: 'employee', employeeId: identifier.toUpperCase() }, { role: 'employer', email: identifier.toLowerCase() }] }).select('+passkeyChallenge +passkeyChallengePurpose +passkeyChallengeContext +passkeyChallengeExpiresAt +passkeys.publicKey');
        const expectedPurpose = req.body.action === 'clock_in' ? 'kiosk_clock_in' : 'kiosk_clock_out';
        if (!employee || !['employee', 'employer'].includes(employee.role) || !allowedBranches.includes(String(req.body.branchId)) || !employee.passkeyChallenge || employee.passkeyChallengePurpose !== expectedPurpose || employee.passkeyChallengeContext !== `${device._id}:${req.body.branchId}` || employee.passkeyChallengeExpiresAt < new Date()) return res.status(400).json({ success: false, error: 'Account verification expired or attendance details changed; start again' });
        const credentialId = req.body.credential.id || req.body.credential.rawId;
        const passkey = employee.passkeys.find(key => key.credentialId === credentialId && String(key.attendanceDevice) === String(device._id));
        if (!passkey) return res.status(401).json({ success: false, error: 'This credential is not registered to the selected employee and phone' });
        const { origin, rpID } = webauthnConfig(req);
        const result = await webauthn.verifyAuthenticationResponse({ response: req.body.credential, expectedChallenge: employee.passkeyChallenge, expectedOrigin: origin, expectedRPID: rpID, credential: { id: passkey.credentialId, publicKey: Buffer.from(passkey.publicKey, 'base64url'), counter: passkey.counter, transports: passkey.transports }, requireUserVerification: true });
        if (!result.verified || !result.authenticationInfo.userVerified) return res.status(401).json({ success: false, error: 'Device verification failed' });
        passkey.counter = result.authenticationInfo.newCounter; passkey.lastUsedAt = new Date(); employee.passkeyChallenge = undefined; employee.passkeyChallengePurpose = null; employee.passkeyChallengeContext = null; employee.passkeyChallengeExpiresAt = null; await employee.save();
        req.user = employee; req.passkeyVerified = true; req.attendanceDevice = device; req.attendanceBranch = req.body.branchId;
        const attendanceResult = req.body.action === 'clock_in' ? await attendanceService.clockIn(req, {}) : await attendanceService.clockOut(req, {});
        await device.markSeen(req.ip);
        res.json({ success: true, ...attendanceResult, method: 'passkey', note: 'The phone verified its local user; it cannot identify which employee fingerprint was used.' });
    } catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.get('/passkeys/status', protect, denySensitiveLocalEmployeeAccess, async (req, res, next) => {
    try { const User = require('../../models/User'); const user = await User.findById(req.user._id).select('passkeys'); res.json({ success: true, enrolled: !!user?.passkeys?.length, count: user?.passkeys?.length || 0 }); }
    catch (err) { next(err); }
});

router.get('/passkeys/employees', protect, authorize('employer'), async (req, res, next) => {
    try {
        const employees = await User.find({ company: req.user.company, role: 'employee', isActive: true }).select('firstName lastName employeeId branch passkeys.credentialId passkeys.deviceType passkeys.enrollmentMode passkeys.attendanceDevice passkeys.createdAt passkeys.lastUsedAt').populate('branch', 'name').populate('passkeys.attendanceDevice', 'name deviceId');
        res.json({ success: true, employees: employees.map(e => ({ id: e.id, firstName: e.firstName, lastName: e.lastName, employeeId: e.employeeId, branch: e.branch?.name || '', passkeys: (e.passkeys || []).map(k => ({ credentialId: k.credentialId, deviceType: k.deviceType, enrollmentMode: k.enrollmentMode, deviceName: k.attendanceDevice?.name, createdAt: k.createdAt, lastUsedAt: k.lastUsedAt })) })) });
    } catch (err) { next(err); }
});

router.delete('/passkeys/employees/:employeeId/:credentialId', protect, authorize('employer'), async (req, res, next) => {
    try {
        const employee = await User.findOne({ _id: req.params.employeeId, company: req.user.company, role: 'employee', isActive: true }).select('firstName lastName passkeys');
        if (!employee) return res.status(404).json({ success: false, error: 'Employee not found' });
        const before = employee.passkeys.length;
        employee.passkeys = employee.passkeys.filter(k => k.credentialId !== req.params.credentialId);
        if (employee.passkeys.length === before) return res.status(404).json({ success: false, error: 'Passkey not found' });
        await employee.save();
        await require('../../utils/auditHelper').log(req, { action: 'EMPLOYEE_PASSKEY_REVOKED', entityType: 'User', entityId: employee._id, entityName: `${employee.firstName} ${employee.lastName}` });
        res.json({ success: true, message: 'Employee device passkey revoked' });
    } catch (err) { next(err); }
});

router.get('/devices', protect, authorize('employer'), async (req, res, next) => {
    try {
        const devices = await Device.find({ company: req.user.company, isSharedAttendance: true, isActive: true }).select('name deviceId type attendanceBranches assignedTo registeredAt lastSeenAt isActive').populate('attendanceBranches', 'name code').populate('assignedTo', 'firstName lastName employeeId').sort({ registeredAt: -1 }).lean();
        res.json({ success: true, devices: devices.map(device => ({ ...device, apiKey: undefined })) });
    } catch (err) { next(err); }
});

router.get('/device-config', protect, authorize('employer'), async (req, res, next) => {
    try {
        const device = await Device.findOne({ company: req.user.company, isSharedAttendance: true, isActive: true })
            .populate('assignedTo', 'firstName lastName employeeId').populate('attendanceBranches', 'name code').lean();
        res.json({ success: true, device: device || null });
    } catch (err) { next(err); }
});

router.post('/device-config/activate', protect, authorize('employer'), [body('employeeId').isMongoId()], validate, async (req, res, next) => {
    try {
        const result = await attendanceService.setAttendanceDevice(req, req.body.employeeId);
        await require('../../utils/auditHelper').log(req, { action: 'ATTENDANCE_DEVICE_ACTIVATED', entityType: 'Device', entityId: result.device.id, entityName: result.device.name });
        res.json({ success: true, ...result, message: 'This employee phone is now the active attendance station.' });
    } catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.post('/device-config/deactivate', protect, authorize('employer'), async (req, res, next) => {
    try {
        await Device.updateMany({ company: req.user.company, isSharedAttendance: true, isActive: true }, { $set: { isActive: false, deactivatedAt: new Date(), deactivatedBy: req.user._id, connectionStatus: 'offline' } });
        res.json({ success: true, message: 'Attendance station deactivated.' });
    } catch (err) { next(err); }
});

// Employer requests an in-person fingerprint/face enrollment on a configured terminal.
router.get('/device-enrollments', protect, authorize('employer'), async (req, res, next) => {
    try {
        const query = { company: req.user.company };
        if (req.query.deviceId) {
            const device = await Device.findOne({ company: req.user.company, deviceId: req.query.deviceId });
            if (!device) return res.status(404).json({ success: false, error: 'Attendance device not found' });
            query.device = device._id;
        }
        const enrollments = await BiometricEnrollment.find(query).populate('employee', 'firstName lastName employeeId branch').populate('device', 'name deviceId').sort({ createdAt: -1 }).limit(200).lean();
        res.json({ success: true, enrollments });
    } catch (err) { next(err); }
});

router.post('/device-enrollments', protect, authorize('employer'), [body('deviceId').notEmpty(), body('employeeId').trim().notEmpty(), body('modality').optional().isIn(['fingerprint', 'face', 'either'])], validate, async (req, res, next) => {
    try {
        const device = await Device.findOne({ company: req.user.company, deviceId: req.body.deviceId, type: 'biometric_reader', isActive: true });
        if (!device) return res.status(404).json({ success: false, error: 'Active biometric terminal not found' });
        const employee = await User.findOne({ employeeId: String(req.body.employeeId).trim().toUpperCase(), company: req.user.company, role: 'employee', isActive: true, accountClosed: false });
        if (!employee) return res.status(404).json({ success: false, error: 'Active employee not found in this company' });
        const allowedBranches = (device.attendanceBranches?.length ? device.attendanceBranches : [device.branch]).filter(Boolean).map(String);
        if (!allowedBranches.includes(String(employee.branch))) return res.status(403).json({ success: false, error: 'This terminal is not enabled for the employee branch' });
        const existing = await BiometricEnrollment.findOne({ company: req.user.company, device: device._id, employee: employee._id, status: 'pending', expiresAt: { $gt: new Date() } });
        if (existing) return res.status(409).json({ success: false, error: 'An enrollment is already waiting on this terminal' });
        const enrollment = await BiometricEnrollment.create({ company: req.user.company, branch: employee.branch, device: device._id, employee: employee._id, requestedBy: req.user._id, modality: req.body.modality || 'either', expiresAt: new Date(Date.now() + 10 * 60 * 1000) });
        await require('../../utils/auditHelper').log(req, { action: 'BIOMETRIC_ENROLLMENT_REQUESTED', entityType: 'BiometricEnrollment', entityId: enrollment._id, entityName: employee.fullName });
        res.status(201).json({ success: true, enrollment: { id: enrollment._id, employeeId: employee.employeeId, status: enrollment.status, expiresAt: enrollment.expiresAt }, message: 'Enrollment request sent. The employee must complete fingerprint or face capture on the selected terminal.' });
    } catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

// Biometric terminal adapter polls for enrollment work. It receives employee ID, not biometric data.
router.get('/terminal/enrollments', async (req, res, next) => {
    try {
        const device = await Device.findOne({ deviceId: req.query.deviceId, type: 'biometric_reader', isActive: true }).select('+apiKey');
        if (!device || !req.get('x-device-key') || !(await device.verifyApiKey(req.get('x-device-key')))) return res.status(401).json({ success: false, error: 'Untrusted or inactive biometric terminal' });
        const pending = await BiometricEnrollment.find({ device: device._id, status: 'pending', expiresAt: { $gt: new Date() } }).populate('employee', 'firstName lastName employeeId').sort({ createdAt: 1 }).limit(20).lean();
        res.json({ success: true, enrollments: pending.map(item => ({ id: item._id, employeeId: item.employee?.employeeId, employeeName: `${item.employee?.firstName || ''} ${item.employee?.lastName || ''}`.trim(), modality: item.modality, expiresAt: item.expiresAt })) });
    } catch (err) { next(err); }
});

router.post('/terminal/enrollments/:id/result', async (req, res, next) => {
    try {
        const device = await Device.findOne({ deviceId: req.body.deviceId, type: 'biometric_reader', isActive: true }).select('+apiKey');
        if (!device || !req.get('x-device-key') || !(await device.verifyApiKey(req.get('x-device-key')))) return res.status(401).json({ success: false, error: 'Untrusted or inactive biometric terminal' });
        if (!['enrolled', 'failed'].includes(req.body.status)) return res.status(400).json({ success: false, error: 'Enrollment result must be enrolled or failed' });
        const enrollment = await BiometricEnrollment.findOne({ _id: req.params.id, device: device._id, status: 'pending', expiresAt: { $gt: new Date() } });
        if (!enrollment) return res.status(404).json({ success: false, error: 'Pending enrollment not found or expired' });
        enrollment.status = req.body.status;
        enrollment.failureReason = req.body.status === 'failed' ? String(req.body.failureReason || 'Terminal enrollment failed').slice(0, 300) : '';
        enrollment.terminalReference = String(req.body.terminalReference || '').slice(0, 160);
        enrollment.completedAt = new Date();
        await enrollment.save();
        if (enrollment.status === 'enrolled') {
            await User.updateOne({ _id: enrollment.employee, company: enrollment.company, isActive: true }, { $set: { biometricsDevice: device._id, biometricsEnrolledAt: enrollment.completedAt } });
        }
        res.json({ success: true, enrollment: { id: enrollment._id, status: enrollment.status } });
    } catch (err) { next(err); }
});

router.post('/passkeys/register/options', protect, async (req, res, next) => {
    try {
        const User = require('../../models/User'); const user = await User.findById(req.user._id).select('+passkeyChallenge +passkeyChallengePurpose +passkeyChallengeExpiresAt passkeys');
        if (!user || user.passkeys.length >= 8) return res.status(400).json({ success: false, error: 'Passkey limit reached' });
        const { origin, rpID } = webauthnConfig(req);
        const options = await buildRegistrationOptions(user, { rpName: 'StockGuardPro', rpID, existing: user.passkeys, residentKey: 'preferred' });
        user.passkeyChallenge = options.challenge; user.passkeyChallengePurpose = 'register'; user.passkeyChallengeExpiresAt = new Date(Date.now() + 5 * 60 * 1000); await user.save();
        res.json({ success: true, options, origin });
    } catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.post('/passkeys/register/verify', protect, async (req, res, next) => {
    try {
        const User = require('../../models/User'); const user = await User.findById(req.user._id).select('+passkeyChallenge +passkeyChallengePurpose +passkeyChallengeExpiresAt passkeys');
        if (!user?.passkeyChallenge || user.passkeyChallengePurpose !== 'register' || user.passkeyChallengeExpiresAt < new Date()) return res.status(400).json({ success: false, error: 'Passkey registration expired; start again' });
        const { origin, rpID } = webauthnConfig(req);
        const verification = await webauthn.verifyRegistrationResponse({ response: req.body, expectedChallenge: user.passkeyChallenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true });
        if (!verification.verified || !verification.registrationInfo?.userVerified) return res.status(400).json({ success: false, error: 'Passkey verification failed' });
        const credential = verification.registrationInfo.credential;
        user.passkeys.push({ credentialId: credential.id, publicKey: Buffer.from(credential.publicKey).toString('base64url'), counter: credential.counter, transports: credential.transports || [], deviceType: verification.registrationInfo.credentialDeviceType, backedUp: verification.registrationInfo.credentialBackedUp });
        user.passkeyChallenge = undefined; user.passkeyChallengePurpose = null; user.passkeyChallengeExpiresAt = null; await user.save();
        await require('../../utils/auditHelper').log(req, { action: 'PASSKEY_ENROLLED', entityType: 'User', entityId: user._id, entityName: user.fullName });
        res.json({ success: true, message: 'Passkey enrolled. Your device may use fingerprint, face unlock, or its screen lock.' });
    } catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.post('/passkeys/clock/options', protect, async (req, res, next) => {
    try {
        if (!['clock_in', 'clock_out'].includes(req.body.action)) return res.status(400).json({ success: false, error: 'Choose clock_in or clock_out' });
        const User = require('../../models/User'); const user = await User.findById(req.user._id).select('+passkeyChallenge +passkeyChallengePurpose +passkeyChallengeExpiresAt passkeys');
        if (!user?.passkeys?.length) return res.status(400).json({ success: false, error: 'Enroll a passkey first' });
        const { rpID } = webauthnConfig(req);
        const options = await webauthn.generateAuthenticationOptions({ rpID, userVerification: 'required', allowCredentials: user.passkeys.map(k => ({ id: k.credentialId, transports: k.transports })) });
        user.passkeyChallenge = options.challenge; user.passkeyChallengePurpose = req.body.action; user.passkeyChallengeExpiresAt = new Date(Date.now() + 5 * 60 * 1000); await user.save();
        res.json({ success: true, options });
    } catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.post('/passkeys/clock/verify', protect, async (req, res, next) => {
    try {
        const User = require('../../models/User'); const user = await User.findById(req.user._id).select('+passkeyChallenge +passkeyChallengePurpose +passkeyChallengeExpiresAt +passkeys.publicKey');
        const action = user?.passkeyChallengePurpose;
        if (!user?.passkeyChallenge || !['clock_in', 'clock_out'].includes(action) || user.passkeyChallengeExpiresAt < new Date()) return res.status(400).json({ success: false, error: 'Passkey verification expired; start again' });
        const { origin, rpID } = webauthnConfig(req);
        const id = req.body.id || req.body.rawId;
        const passkey = user.passkeys.find(k => k.credentialId === id);
        if (!passkey) return res.status(401).json({ success: false, error: 'Passkey is not registered to this account' });
        const verification = await webauthn.verifyAuthenticationResponse({ response: req.body, expectedChallenge: user.passkeyChallenge, expectedOrigin: origin, expectedRPID: rpID, credential: { id: passkey.credentialId, publicKey: Buffer.from(passkey.publicKey, 'base64url'), counter: passkey.counter, transports: passkey.transports }, requireUserVerification: true });
        if (!verification.verified || !verification.authenticationInfo.userVerified) return res.status(401).json({ success: false, error: 'Passkey verification failed' });
        passkey.counter = verification.authenticationInfo.newCounter; passkey.lastUsedAt = new Date(); user.passkeyChallenge = undefined; user.passkeyChallengePurpose = null; user.passkeyChallengeExpiresAt = null; await user.save();
        req.user = user; req.passkeyVerified = true;
        const result = action === 'clock_in' ? await attendanceService.clockIn(req, {}) : await attendanceService.clockOut(req, {});
        res.json({ success: true, ...result, method: 'passkey' });
    } catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

// Clock-in/out require an authenticated employee session. Browsers cannot prove
// fingerprint/Face ID with the boolean flags previously accepted here.
router.post('/clock-in', protect, async (req, res, next) => {
    try { res.json({ success: true, ...(await attendanceService.clockIn(req, req.body)) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.post('/clock-out', protect, async (req, res, next) => {
    try { res.json({ success: true, ...(await attendanceService.clockOut(req, req.body)) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.post('/set-device', protect, authorize('employer'), async (req, res, next) => {
    try {
        const result = await attendanceService.setAttendanceDevice(req, req.body.employeeId);
        res.json({ success: true, ...result });
    } catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

// Trusted terminal integration. The terminal/vendor must verify the biometric
// match locally and send events over HTTPS with its registered device key.
router.post('/device-event', async (req, res, next) => {
    try {
        const { deviceId, employeeId, eventId, eventType, capturedAt, branchId, modality = 'fingerprint' } = req.body;
        if (!deviceId || !employeeId || !eventId || !['clock_in', 'clock_out'].includes(eventType) || !capturedAt) return res.status(400).json({ success: false, error: 'Device event fields are incomplete' });
        if (!['fingerprint', 'face'].includes(modality)) return res.status(400).json({ success: false, error: 'Biometric modality must be fingerprint or face' });
        const timestamp = new Date(capturedAt);
        if (Number.isNaN(timestamp.getTime()) || Math.abs(Date.now() - timestamp.getTime()) > 120000) return res.status(400).json({ success: false, error: 'Event timestamp is invalid or expired' });
        const deviceKey = req.get('x-device-key');
        if (!deviceKey) return res.status(401).json({ success: false, error: 'Device key required' });
        const device = await Device.findOne({ deviceId, isActive: true }).select('+apiKey');
        if (!device || device.type !== 'biometric_reader' || !(await device.verifyApiKey(deviceKey))) return res.status(401).json({ success: false, error: 'Untrusted or inactive biometric terminal' });
        if (await BiometricEvent.exists({ device: device._id, eventId })) return res.status(409).json({ success: false, error: 'Duplicate device event' });
        const allowedBranches = (device.attendanceBranches?.length ? device.attendanceBranches : [device.branch]).filter(Boolean).map(String);
        const employee = await User.findOne({ _id: employeeId, company: device.company, role: 'employee', isActive: true, accountClosed: false });
        if (!employee || (!device.isSharedAttendance && device.assignedTo && String(device.assignedTo) !== String(employee._id))) return res.status(403).json({ success: false, error: 'Employee is not assigned to this terminal' });
        const eventBranch = String(branchId || employee.branch);
        if (!allowedBranches.includes(eventBranch)) return res.status(403).json({ success: false, error: 'Attendance terminal is not configured for this branch' });
        if (device.isSharedAttendance) {
            const enrollment = await BiometricEnrollment.findOne({ company: device.company, device: device._id, employee: employee._id, status: 'enrolled' });
            if (!enrollment) return res.status(403).json({ success: false, error: 'Employee biometric has not been enrolled on this terminal' });
        }
        const now = new Date(); now.setHours(0, 0, 0, 0);
        const company = await Company.findById(device.company);
        let attendance = await Attendance.findOne({ company: device.company, employee: employee._id, date: now });
        if (!attendance && eventType === 'clock_out') return res.status(409).json({ success: false, error: 'No clock-in found today' });
        if (!attendance) attendance = new Attendance({ company: device.company, branch: eventBranch, employee: employee._id, date: now });
        if (String(attendance.branch) !== eventBranch) return res.status(409).json({ success: false, error: 'Attendance was already opened under a different branch today' });
        if (eventType === 'clock_in') {
            attendance.recordClockIn({ deviceId, deviceRef: device._id, fingerprintVerified: modality === 'fingerprint', faceVerified: modality === 'face', ipAddress: req.ip, method: modality, expectedStart: company?.settings?.workingHours?.start || '08:00' });
        } else {
            attendance.recordClockOut({ deviceId, deviceRef: device._id, fingerprintVerified: modality === 'fingerprint', faceVerified: modality === 'face', ipAddress: req.ip, method: modality, expectedEnd: company?.settings?.workingHours?.end || '17:00' });
        }
        await attendance.save();
        try { await BiometricEvent.create({ company: device.company, branch: eventBranch, device: device._id, eventId, employee: employee._id, eventType, recordedAt: timestamp }); }
        catch (err) { if (err.code === 11000) return res.status(409).json({ success: false, error: 'Duplicate device event' }); throw err; }
        await device.markSeen(req.ip);
        res.json({ success: true, attendance: attendance.toPublicJSON() });
    } catch (err) { next(err); }
});

// Protected — everything else
router.get('/today', protect, denySensitiveLocalEmployeeAccess, authorizeFunction('manager'), async (req, res, next) => {
    try { res.json({ success: true, ...(await attendanceService.getToday(req)) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.get('/employee/:employeeId', protect, denySensitiveLocalEmployeeAccess, async (req, res, next) => {
    try { res.json({ success: true, ...(await attendanceService.getEmployeeAttendance(req, req.params.employeeId, req.query)) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.post('/absence-reason', protect, [
    body('date').notEmpty(),
    body('reason').notEmpty()
], validate, async (req, res, next) => {
    try { res.json({ success: true, attendance: await attendanceService.submitAbsenceReason(req, req.body) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

module.exports = router;
