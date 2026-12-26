const mongoose = require('mongoose');

const softwareReleaseSchema = new mongoose.Schema({
    releaseId: { type: String, required: true, unique: true, trim: true, maxlength: 100 },
    version: { type: String, required: true, trim: true, maxlength: 60 },
    channel: { type: String, enum: ['stable', 'beta', 'emergency'], default: 'stable', index: true },
    status: { type: String, enum: ['draft', 'approved', 'paused', 'cancelled'], default: 'draft', index: true },
    packageName: { type: String, required: true, maxlength: 180 },
    packageUrl: { type: String, required: true, maxlength: 1000 },
    manifestUrl: { type: String, required: true, maxlength: 1000 },
    signatureUrl: { type: String, required: true, maxlength: 1000 },
    packageSha256: { type: String, required: true, lowercase: true, match: /^[a-f0-9]{64}$/ },
    // The package hash is mandatory. The manifest is authenticated by its
    // detached signature, so a manifest hash is optional for older releases.
    manifestSha256: { type: String, default: '', lowercase: true, match: /^$|^[a-f0-9]{64}$/ },
    minimumNodeVersion: { type: String, default: '22.3.0', maxlength: 30 },
    databaseSchemaVersion: { type: Number, default: 0, min: 0 },
    releaseNotes: { type: String, default: '', maxlength: 12000 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'PlatformAdmin', required: true },
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'PlatformAdmin', default: null },
    approvedAt: { type: Date, default: null },
    pausedAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null }
}, { timestamps: true });

softwareReleaseSchema.index({ status: 1, channel: 1, createdAt: -1 });
module.exports = mongoose.model('SoftwareRelease', softwareReleaseSchema);
