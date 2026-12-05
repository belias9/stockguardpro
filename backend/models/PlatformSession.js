const mongoose = require('mongoose');

const platformSessionSchema = new mongoose.Schema({
    admin: { type: mongoose.Schema.Types.ObjectId, ref: 'PlatformAdmin', required: true, index: true },
    jtiHash: { type: String, required: true, unique: true, select: false },
    ipAddress: { type: String, maxlength: 64, default: null },
    userAgent: { type: String, maxlength: 400, default: null },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null }
}, { timestamps: true, versionKey: false });
platformSessionSchema.index({ admin: 1, revokedAt: 1, expiresAt: 1 });
platformSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model('PlatformSession', platformSessionSchema);
