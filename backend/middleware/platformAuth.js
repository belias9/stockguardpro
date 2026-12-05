const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const PlatformAdmin = require('../models/PlatformAdmin');
const PlatformSession = require('../models/PlatformSession');

const PLATFORM_ROLE_PERMISSIONS = Object.freeze({
    super_admin: [
        'analytics.read', 'company.read', 'company.status', 'subscription.read', 'subscription.manage',
        'payment.read', 'payment.review', 'plan.manage', 'accounts.manage', 'roles.read',
        'platform.audit.read', 'support.read', 'support.manage', 'announcement.read', 'announcement.manage',
        'incident.read', 'incident.manage', 'datarequest.read', 'datarequest.manage', 'health.read',
        'backup.read', 'security.read', 'feature.read', 'feature.manage', 'integration.read',
        'integration.manage', 'release.read', 'release.manage', 'api.read', 'api.manage',
        'settings.read', 'settings.manage'
    ],
    analytics_super_admin: [
        'analytics.read', 'company.read', 'company.status', 'subscription.read', 'subscription.manage',
        'payment.read', 'payment.review', 'plan.manage', 'accounts.manage', 'roles.read',
        'platform.audit.read', 'support.read', 'support.manage', 'announcement.read', 'announcement.manage',
        'incident.read', 'incident.manage', 'datarequest.read', 'datarequest.manage', 'health.read',
        'backup.read', 'security.read', 'feature.read', 'feature.manage', 'integration.read',
        'integration.manage', 'release.read', 'release.manage', 'api.read', 'api.manage',
        'settings.read', 'settings.manage'
    ],
    operations_admin: ['company.read', 'company.status', 'subscription.read', 'platform.audit.read', 'analytics.read', 'announcement.read', 'announcement.manage', 'incident.read', 'incident.manage', 'datarequest.read', 'datarequest.manage'],
    billing_manager: ['company.read', 'subscription.read', 'subscription.manage', 'payment.read', 'payment.review', 'analytics.read', 'plan.manage'],
    support_agent: ['company.read', 'support.read', 'support.manage', 'announcement.read'],
    support: ['company.read', 'support.read', 'support.manage'], // legacy support role
    technical_admin: ['health.read', 'backup.read', 'security.read', 'platform.audit.read', 'feature.read', 'feature.manage', 'integration.read', 'integration.manage', 'release.read', 'release.manage', 'api.read', 'api.manage', 'incident.read', 'incident.manage', 'settings.read'],
    auditor: ['company.read', 'subscription.read', 'payment.read', 'analytics.read', 'platform.audit.read', 'health.read', 'backup.read', 'security.read', 'support.read', 'datarequest.read', 'settings.read']
});

async function protectPlatform(req, res, next) {
    try {
        const cookie = String(req.headers.cookie || '').split(';').map(part => part.trim()).find(part => part.startsWith('sgp_platform_session='));
        const cookieToken = cookie ? decodeURIComponent(cookie.slice('sgp_platform_session='.length)) : null;
        const token = req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : cookieToken;
        if (!token || !process.env.PLATFORM_JWT_SECRET) return res.status(401).json({ success: false, error: 'Platform authentication required' });
        const decoded = jwt.verify(token, process.env.PLATFORM_JWT_SECRET);
        const admin = await PlatformAdmin.findById(decoded.id);
        if (!admin || !admin.isActive || Number(decoded.sessionVersion || 0) !== Number(admin.sessionVersion || 0)) return res.status(401).json({ success: false, error: 'Platform account unavailable or session revoked' });
        if (admin.role === 'analytics_super_admin') {
            admin.role = 'super_admin';
        }
        if (!decoded.jti) return res.status(401).json({ success: false, error: 'Platform session format expired; sign in again' });
        const jtiHash = crypto.createHash('sha256').update(decoded.jti).digest('hex');
        const session = await PlatformSession.findOne({ admin: admin._id, jtiHash, revokedAt: null, expiresAt: { $gt: new Date() } }).select('_id');
        if (!session) return res.status(401).json({ success: false, error: 'Platform session expired or revoked' });
        req.platformSession = session;
        req.platformAdmin = admin;
        if (admin.requirePasswordChange && !['/auth/change-password', '/auth/logout', '/me'].includes(req.path)) {
            return res.status(403).json({ success: false, error: 'Change your temporary password before continuing', code: 'PASSWORD_CHANGE_REQUIRED' });
        }
        next();
    } catch { res.status(401).json({ success: false, error: 'Invalid platform token' }); }
}

function platformRole(...roles) {
    return (req, res, next) => roles.includes(req.platformAdmin?.role) ? next() : res.status(403).json({ success: false, error: 'Platform permission denied' });
}

function platformPermission(...permissions) {
    return (req, res, next) => {
        const granted = PLATFORM_ROLE_PERMISSIONS[req.platformAdmin?.role] || [];
        if (permissions.some(permission => granted.includes(permission))) return next();
        return res.status(403).json({ success: false, error: 'Platform permission denied' });
    };
}

module.exports = { protectPlatform, platformRole, platformPermission, PLATFORM_ROLE_PERMISSIONS };
