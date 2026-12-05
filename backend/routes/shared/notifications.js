const express = require('express');
const router = express.Router();
const { protect } = require('../../middleware/auth');
const Notification = require('../../models/Notification');

router.use(protect);

router.get('/unread-count', async (req, res, next) => {
    try {
        const rows = await Notification.aggregate([
            { $match: { company: req.user.company, recipient: req.user._id, readAt: null } },
            { $group: { _id: '$page', count: { $sum: 1 } } }
        ]);
        const byPage = Object.fromEntries(rows.map(row => [row._id || 'manager-approvals', row.count]));
        res.json({ success: true, count: rows.reduce((sum, row) => sum + row.count, 0), byPage });
    }
    catch (err) { next(err); }
});

router.get('/', async (req, res, next) => {
    try {
        const notifications = await Notification.find({ company: req.user.company, recipient: req.user._id }).sort({ createdAt: -1 }).limit(50).lean();
        res.json({ success: true, notifications });
    } catch (err) { next(err); }
});

router.post('/:id/read', async (req, res, next) => {
    try {
        const notification = await Notification.findOneAndUpdate({ _id: req.params.id, company: req.user.company, recipient: req.user._id, readAt: null }, { readAt: new Date() }, { new: true });
        res.json({ success: true, notification });
    } catch (err) { next(err); }
});

router.post('/read-all', async (req, res, next) => {
    try { await Notification.updateMany({ company: req.user.company, recipient: req.user._id, readAt: null }, { readAt: new Date() }); res.json({ success: true }); }
    catch (err) { next(err); }
});

module.exports = router;
