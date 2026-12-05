require('dotenv').config();
const mongoose = require('mongoose');
const PlatformAdmin = require('../models/PlatformAdmin');

(async () => {
    if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
    await mongoose.connect(process.env.MONGODB_URI);
    const result = await PlatformAdmin.updateMany({ role: 'analytics_super_admin' }, { $set: { role: 'super_admin' } });
    console.log(`Converted ${result.modifiedCount ?? result.nModified ?? 0} platform account(s) to super_admin.`);
    await mongoose.disconnect();
})().catch(error => { console.error(error.message); process.exitCode = 1; });
