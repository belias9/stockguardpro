const Notification = require('../models/Notification');
const User = require('../models/User');
const socket = require('../config/socket');

async function notifyApprovalIncharge({ company, branch, recipientIds = [], type, title, message, page = 'manager-approvals', entityType, entityId }) {
    const users = await User.find({ company, isActive: true, $or: [{ role: 'employer' }, { activeRoles: 'manager' }] }).select('_id');
    const ids = [...new Set([...users.map(user => String(user._id)), ...(recipientIds || []).map(id => String(id))])];
    const docs = ids.map(recipient => ({ company, recipient, type, title, message, page, entityType, entityId }));
    if (!docs.length) return [];
    const notifications = await Notification.insertMany(docs);
    notifications.forEach(n => socket.emitNotification(company, n.recipient, { id: n._id, type, title, message, page }));
    return notifications;
}

async function notifyUsers({ company, userIds, type, title, message, page = 'notifications', entityType, entityId }) {
    const ids = [...new Set((userIds || []).map(id => String(id)))];
    const docs = ids.map(recipient => ({ company, recipient, type, title, message, page, entityType, entityId }));
    if (!docs.length) return [];
    const notifications = await Notification.insertMany(docs);
    notifications.forEach(n => socket.emitNotification(company, n.recipient, { id: n._id, type, title, message, page }));
    return notifications;
}

async function resolveNotifications({ company, entityType, entityId }) {
    if (!company || !entityType || !entityId) return { modifiedCount: 0 };
    return Notification.updateMany({ company, entityType, entityId, readAt: null }, { readAt: new Date() });
}

module.exports = { notifyApprovalIncharge, notifyUsers, resolveNotifications };
