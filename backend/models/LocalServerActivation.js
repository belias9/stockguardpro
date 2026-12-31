const mongoose = require('mongoose');

const schema = new mongoose.Schema({
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    serverId: { type: String, trim: true, maxlength: 160, default: '' },
    serverName: { type: String, trim: true, maxlength: 160, required: true },
    requestedBranches: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Branch' }],
    allowedBranches: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Branch' }],
    tokenHash: { type: String, select: false, default: '' },
    tokenPrefix: { type: String, default: '' },
    status: { type: String, enum: ['pending', 'active', 'revoked', 'expired'], default: 'pending', index: true },
    issuedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'PlatformAdmin', default: null },
    issuedAt: { type: Date, default: null },
    expiresAt: { type: Date, default: null },
    maxDevices: { type: Number, min: 1, max: 10000, default: 10 },
    lastValidatedAt: { type: Date, default: null },
    lastHeartbeatAt: { type: Date, default: null },
    installedVersion: { type: String, default: '', maxlength: 60 },
    agentVersion: { type: String, default: '', maxlength: 60 },
    revokedAt: { type: Date, default: null },
    revokedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'PlatformAdmin', default: null },
    revocationReason: { type: String, maxlength: 500, default: '' }
}, { timestamps: true });

schema.index({ company: 1, status: 1 });
schema.index({ serverId: 1, status: 1 });

module.exports = mongoose.model('LocalServerActivation', schema);
