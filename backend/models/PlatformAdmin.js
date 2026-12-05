const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const platformAdminSchema = new mongoose.Schema({
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    password: { type: String, required: true, select: false },
    name: { type: String, required: true, trim: true },
    role: { type: String, enum: ['super_admin', 'analytics_super_admin', 'operations_admin', 'billing_manager', 'support_agent', 'technical_admin', 'auditor', 'support'], default: 'super_admin' },
    isActive: { type: Boolean, default: true },
    requirePasswordChange: { type: Boolean, default: false },
    sessionVersion: { type: Number, default: 0 },
    lastLoginAt: Date,
    lastLoginIp: String
}, { timestamps: true });

platformAdminSchema.pre('save', async function (next) {
    if (!this.isModified('password')) return next();
    this.password = await bcrypt.hash(this.password, 12);
    next();
});
platformAdminSchema.methods.comparePassword = function (value) { return bcrypt.compare(value, this.password); };

module.exports = mongoose.model('PlatformAdmin', platformAdminSchema);
