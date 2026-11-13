const mongoose = require('mongoose');

const retentionPolicySchema = new mongoose.Schema({
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, unique: true, index: true },
    activeOperationalDays: { type: Number, default: 180, min: 1 },
    archiveDays: { type: Number, default: 365, min: 1 },
    backupRetentionDays: { type: Number, default: 365, min: 1 },
    categoryDays: { type: Map, of: Number, default: {} },
    archiveEnabled: { type: Boolean, default: true },
    schedule: { type: String, enum: ['daily', 'weekly', 'monthly'], default: 'daily' },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
}, { timestamps: true });

module.exports = mongoose.model('RetentionPolicy', retentionPolicySchema);
