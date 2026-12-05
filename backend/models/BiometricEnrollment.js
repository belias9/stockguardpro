const mongoose = require('mongoose');

const biometricEnrollmentSchema = new mongoose.Schema({
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    branch: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', required: true, index: true },
    device: { type: mongoose.Schema.Types.ObjectId, ref: 'Device', required: true, index: true },
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    status: { type: String, enum: ['pending', 'enrolled', 'failed', 'revoked'], default: 'pending', index: true },
    modality: { type: String, enum: ['fingerprint', 'face', 'either'], default: 'either' },
    terminalReference: { type: String, default: '', maxlength: 160 },
    failureReason: { type: String, default: '', maxlength: 300 },
    expiresAt: { type: Date, required: true, index: true },
    completedAt: { type: Date, default: null }
}, { timestamps: true });

biometricEnrollmentSchema.index({ company: 1, device: 1, employee: 1, status: 1 });
module.exports = mongoose.model('BiometricEnrollment', biometricEnrollmentSchema);
