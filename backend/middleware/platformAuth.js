const jwt = require('jsonwebtoken');
const PlatformAdmin = require('../models/PlatformAdmin');

async function protectPlatform(req, res, next) {
    try {
        const token = req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : null;
        if (!token || !process.env.PLATFORM_JWT_SECRET) return res.status(401).json({ success: false, error: 'Platform authentication required' });
        const decoded = jwt.verify(token, process.env.PLATFORM_JWT_SECRET);
        const admin = await PlatformAdmin.findById(decoded.id);
        if (!admin || !admin.isActive) return res.status(401).json({ success: false, error: 'Platform account unavailable' });
        req.platformAdmin = admin;
        next();
    } catch { res.status(401).json({ success: false, error: 'Invalid platform token' }); }
}

function platformRole(...roles) {
    return (req, res, next) => roles.includes(req.platformAdmin?.role) ? next() : res.status(403).json({ success: false, error: 'Platform permission denied' });
}

module.exports = { protectPlatform, platformRole };
