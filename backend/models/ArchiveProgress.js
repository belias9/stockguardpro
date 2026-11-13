const mongoose = require('mongoose');

const archiveProgressSchema = new mongoose.Schema({
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true },
    sourceCollection: { type: String, required: true },
    retentionDays: { type: Number, required: true },
    lastScannedCreatedAt: { type: Date, default: null },
    lastScannedId: { type: mongoose.Schema.Types.ObjectId, default: null },
    lastCompletedAt: { type: Date, default: null },
    lastErrorAt: { type: Date, default: null },
    lastError: { type: String, default: null, maxlength: 500 }
}, { timestamps: true });

archiveProgressSchema.index({ company: 1, sourceCollection: 1 }, { unique: true });

module.exports = mongoose.model('ArchiveProgress', archiveProgressSchema);
