require('dotenv').config();
const mongoose = require('mongoose');
const PlatformAdmin = require('../models/PlatformAdmin');

(async () => {
    if (!process.env.MONGODB_URI || !process.env.PLATFORM_ADMIN_EMAIL || !process.env.PLATFORM_ADMIN_PASSWORD || !process.env.PLATFORM_ADMIN_NAME) throw new Error('Set MONGODB_URI, PLATFORM_ADMIN_EMAIL, PLATFORM_ADMIN_PASSWORD, and PLATFORM_ADMIN_NAME');
    if (!process.env.PLATFORM_JWT_SECRET || process.env.PLATFORM_JWT_SECRET.length < 32) throw new Error('Set a unique PLATFORM_JWT_SECRET with at least 32 characters');
    await mongoose.connect(process.env.MONGODB_URI);
    if (await PlatformAdmin.exists({ email: process.env.PLATFORM_ADMIN_EMAIL.toLowerCase() })) throw new Error('Platform admin already exists');
    await PlatformAdmin.create({ email: process.env.PLATFORM_ADMIN_EMAIL, password: process.env.PLATFORM_ADMIN_PASSWORD, name: process.env.PLATFORM_ADMIN_NAME, role: 'super_admin' });
    console.log('Platform Super Admin provisioned. Remove the bootstrap password from the environment after use.');
    await mongoose.disconnect();
})().catch(async error => { console.error(error.message); try { await mongoose.disconnect(); } catch {} process.exitCode = 1; });
