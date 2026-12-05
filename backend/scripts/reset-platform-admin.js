require('dotenv').config();
const mongoose = require('mongoose');
const PlatformAdmin = require('../models/PlatformAdmin');
const PlatformSession = require('../models/PlatformSession');

(async () => {
    const email = String(process.env.PLATFORM_ADMIN_EMAIL || '').trim().toLowerCase();
    const password = String(process.env.PLATFORM_ADMIN_PASSWORD || '');
    if (!process.env.MONGODB_URI || !email || password.length < 12 || !process.env.PLATFORM_JWT_SECRET || process.env.PLATFORM_JWT_SECRET.length < 32) {
        throw new Error('Set MONGODB_URI, PLATFORM_JWT_SECRET, PLATFORM_ADMIN_EMAIL, and a new PLATFORM_ADMIN_PASSWORD of at least 12 characters in the private environment');
    }
    await mongoose.connect(process.env.MONGODB_URI);
    const admin = await PlatformAdmin.findOne({ email });
    if (!admin) throw new Error('Platform account was not found; use the one-time provisioning command for a new account');
    admin.password = password;
    admin.requirePasswordChange = true;
    admin.sessionVersion = (admin.sessionVersion || 0) + 1;
    await admin.save();
    await PlatformSession.updateMany({ admin: admin._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
    console.log('Platform administrator access reset. Remove the temporary password from the environment; a password change is required at next sign in.');
})().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(async () => { if (mongoose.connection.readyState) await mongoose.disconnect(); });
