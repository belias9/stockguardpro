const mongoose = require('mongoose');

const releaseAssignmentSchema = new mongoose.Schema({
    release: { type: mongoose.Schema.Types.ObjectId, ref: 'SoftwareRelease', required: true, index: true },
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    status: { type: String, enum: ['pending', 'scheduled', 'downloading', 'installing', 'installed', 'failed', 'paused', 'cancelled'], default: 'pending', index: true },
    scheduledAt: { type: Date, default: null },
    assignedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'PlatformAdmin', required: true },
    assignedAt: { type: Date, default: Date.now },
    attempts: { type: Number, default: 0, min: 0 },
    lastCheckedAt: { type: Date, default: null },
    lastReportedAt: { type: Date, default: null },
    installedVersion: { type: String, default: '', maxlength: 60 },
    installedAt: { type: Date, default: null },
    lastError: { type: String, default: '', maxlength: 2000 },
    agentVersion: { type: String, default: '', maxlength: 60 },
    serverId: { type: String, default: '', maxlength: 160 },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} }
}, { timestamps: true });

releaseAssignmentSchema.index({ release: 1, company: 1 }, { unique: true });
releaseAssignmentSchema.index({ company: 1, status: 1, scheduledAt: 1 });
module.exports = mongoose.model('ReleaseAssignment', releaseAssignmentSchema);
