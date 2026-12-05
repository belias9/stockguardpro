const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const { protect, authorize } = require('../../middleware/auth');
const Device = require('../../models/Device');
const Branch = require('../../models/Branch');
const auditHelper = require('../../utils/auditHelper');

const validate = (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ success: false, error: errors.array()[0].msg });
    next();
};

// Get current active device for company/branch
router.get('/', protect, authorize('employer'), async (req, res, next) => {
    try {
        const devices = await Device.find({ company: req.user.company, isActive: true })
            .sort({ registeredAt: -1 });
        res.json({ success: true, devices: devices.map(device => device.toPublicJSON()) });
    } catch (err) { next(err); }
});

router.get('/current', protect, async (req, res, next) => {
    try {
        const branchId = req.user.role === 'employer' ? req.branch : req.user.branch;
        const device = await Device.findActive(req.user.company, branchId);
        res.json({ success: true, device: device ? device.toPublicJSON() : null });
    } catch (err) { next(err); }
});

// Register an additional device; terminals and phones may coexist.
router.post('/register', protect, authorize('employer'), [
    body('name').notEmpty(),
    body('deviceId').notEmpty(),
    body('attendanceBranches').optional().isArray(),
    body('isSharedAttendance').optional().isBoolean()
], validate, async (req, res, next) => {
    try {
        const { name, deviceId, type = 'phone', assignedTo } = req.body;
        const branchId = req.branch || null;
        if (!['phone', 'tablet', 'pos', 'scanner', 'biometric_reader'].includes(type)) return res.status(400).json({ success: false, error: 'Unsupported device type' });
        const attendanceBranches = (type === 'biometric_reader' || req.body.isSharedAttendance) ? [...new Set((req.body.attendanceBranches || (branchId ? [String(branchId)] : [])).map(String))] : [];
        if (type === 'biometric_reader' && !attendanceBranches.length) return res.status(400).json({ success: false, error: 'Select at least one branch for this biometric terminal' });
        if (req.body.isSharedAttendance && !['phone', 'biometric_reader'].includes(type)) return res.status(400).json({ success: false, error: 'Shared attendance is supported on a phone or biometric terminal' });
        if (req.body.isSharedAttendance && !attendanceBranches.length) return res.status(400).json({ success: false, error: 'Select at least one branch for this shared attendance device' });
        if (attendanceBranches.length) {
            const validCount = await Branch.countDocuments({ _id: { $in: attendanceBranches }, company: req.user.company, isActive: true });
            if (validCount !== attendanceBranches.length) return res.status(400).json({ success: false, error: 'One or more selected attendance branches are invalid' });
        }
        if (assignedTo) {
            const User = require('../../models/User');
            const employee = await User.findOne({ _id: assignedTo, company: req.user.company, role: 'employee', isActive: true });
            if (!employee || (req.body.isSharedAttendance || type === 'biometric_reader'
                ? !attendanceBranches.includes(String(employee.branch))
                : String(employee.branch) !== String(branchId))) return res.status(400).json({ success: false, error: 'Assigned employee must be active in a branch served by this device' });
        }

        const duplicateDevice = await Device.exists({ deviceId: String(deviceId).trim() });
        if (duplicateDevice) return res.status(409).json({ success: false, error: 'Duplicate value for deviceId. Enter a different device ID.' });

        // Create new device
        const rawApiKey = Device.generateApiKey();
        const device = await Device.create({
            company: req.user.company,
            branch: attendanceBranches.length ? (attendanceBranches.length === 1 ? attendanceBranches[0] : null) : branchId,
            attendanceBranches,
            isSharedAttendance: !!req.body.isSharedAttendance,
            name,
            deviceId,
            type,
            apiKey: rawApiKey,
            assignedTo: assignedTo || null,
            registeredBy: req.user._id
        });

        await auditHelper.log(req, {
            action: 'DEVICE_REGISTER',
            entityType: 'Device',
            entityId: device._id,
            entityName: device.name
        });

        // Return API key ONCE (client must save it)
        res.status(201).json({
            success: true,
            device: device.toPublicJSON(),
            apiKey: rawApiKey // shown only once
        });
    } catch (err) {
        // The unique index remains the final guard against simultaneous registrations.
        if (err.code === 11000 && (err.keyPattern?.deviceId || String(err.message).includes('deviceId'))) {
            return res.status(409).json({ success: false, error: 'Duplicate value for deviceId. Enter a different device ID.' });
        }
        next(err);
    }
});

// Deactivate device
router.delete('/:id', protect, authorize('employer'), async (req, res, next) => {
    try {
        const device = await Device.findOne({ _id: req.params.id, company: req.user.company });
        if (!device) return res.status(404).json({ success: false, error: 'Not found' });
        device.isActive = false;
        device.deactivatedAt = new Date();
        device.deactivatedBy = req.user._id;
        await device.save();
        res.json({ success: true, message: 'Device deactivated' });
    } catch (err) { next(err); }
});

module.exports = router;
