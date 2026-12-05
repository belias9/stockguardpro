const express = require('express');
const { body, param, validationResult } = require('express-validator');
const { protect } = require('../../middleware/auth');
const User = require('../../models/User');
const EmployeeSchedule = require('../../models/EmployeeSchedule');
const WorkforceTask = require('../../models/WorkforceTask');
const router = express.Router();

function managerOnly(req, res, next) {
    if (req.user.role !== 'employer' && !(req.user.activeRoles || []).includes('manager')) return res.status(403).json({ success: false, error: 'Employer or manager permission required' });
    next();
}
function validate(req, res, next) { const errors = validationResult(req); if (!errors.isEmpty()) return res.status(400).json({ success: false, error: errors.array()[0].msg }); next(); }
function branchScope(req) { return req.user.role === 'employer' ? (req.branch ? { branch: req.branch } : {}) : { branch: req.user.branch }; }

router.get('/schedules', protect, managerOnly, async (req, res, next) => {
    try { const schedules = await EmployeeSchedule.find({ company: req.user.company, ...branchScope(req), isActive: true }).populate('employee', 'firstName lastName employeeId').sort({ employee: 1, weekday: 1 }).lean(); res.json({ success: true, schedules }); } catch (err) { next(err); }
});
router.post('/schedules', protect, managerOnly, [body('employeeId').isMongoId(), body('branch').isMongoId(), body('weekday').isInt({ min: 0, max: 6 }), body('startTime').matches(/^([01]\d|2[0-3]):[0-5]\d$/), body('endTime').matches(/^([01]\d|2[0-3]):[0-5]\d$/)], validate, async (req, res, next) => {
    try {
        const employee = await User.findOne({ _id: req.body.employeeId, company: req.user.company, role: 'employee', isActive: true }).select('_id branch').lean();
        if (!employee || String(employee.branch) !== String(req.body.branch)) return res.status(400).json({ success: false, error: 'Employee and schedule branch must belong to this company and match' });
        if (req.user.role !== 'employer' && String(req.user.branch) !== String(req.body.branch)) return res.status(403).json({ success: false, error: 'Manager may only schedule their own branch' });
        const schedule = await EmployeeSchedule.create({ company: req.user.company, branch: req.body.branch, employee: employee._id, weekday: req.body.weekday, startTime: req.body.startTime, endTime: req.body.endTime, activeFrom: req.body.activeFrom || null, activeUntil: req.body.activeUntil || null, notes: String(req.body.notes || '').slice(0, 500) });
        res.status(201).json({ success: true, schedule });
    } catch (err) { next(err); }
});
router.get('/tasks', protect, managerOnly, async (req, res, next) => {
    try { const tasks = await WorkforceTask.find({ company: req.user.company, ...branchScope(req) }).populate('assignee', 'firstName lastName employeeId').sort({ dueAt: 1, priority: -1 }).limit(500).lean(); res.json({ success: true, tasks }); } catch (err) { next(err); }
});
router.post('/tasks', protect, managerOnly, [body('assignee').isMongoId(), body('branch').isMongoId(), body('title').trim().notEmpty().isLength({ max: 200 }), body('estimatedHours').optional().isFloat({ min: 0 })], validate, async (req, res, next) => {
    try {
        if (req.user.role !== 'employer' && String(req.user.branch) !== String(req.body.branch)) return res.status(403).json({ success: false, error: 'Manager may only assign tasks in their branch' });
        const employee = await User.findOne({ _id: req.body.assignee, company: req.user.company, branch: req.body.branch, role: 'employee', isActive: true }).select('_id').lean();
        if (!employee) return res.status(400).json({ success: false, error: 'Active employee not found in this branch' });
        const task = await WorkforceTask.create({ company: req.user.company, branch: req.body.branch, assignee: employee._id, title: req.body.title, description: String(req.body.description || '').slice(0, 2000), priority: req.body.priority, dueAt: req.body.dueAt || null, estimatedHours: Number(req.body.estimatedHours) || 0, createdBy: req.user._id });
        res.status(201).json({ success: true, task });
    } catch (err) { next(err); }
});
router.put('/tasks/:id/status', protect, [param('id').isMongoId(), body('status').isIn(['planned', 'in_progress', 'completed', 'cancelled'])], validate, async (req, res, next) => {
    try {
        const task = await WorkforceTask.findOne({ _id: req.params.id, company: req.user.company, ...branchScope(req) });
        if (!task) return res.status(404).json({ success: false, error: 'Task not found' });
        if (req.user.role !== 'employer' && String(task.assignee) !== String(req.user._id) && !(req.user.activeRoles || []).includes('manager')) return res.status(403).json({ success: false, error: 'Not allowed to update this task' });
        task.status = req.body.status; if (task.status === 'completed') task.completedAt = new Date(); if (req.body.actualHours !== undefined) task.actualHours = Number(req.body.actualHours) || 0; await task.save(); res.json({ success: true, task });
    } catch (err) { next(err); }
});
module.exports = router;
