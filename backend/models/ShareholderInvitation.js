const mongoose = require('mongoose');

const shareholderInvitationSchema = new mongoose.Schema({
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    invitedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    email: { type: String, required: true, trim: true, lowercase: true, maxlength: 160 },
    tokenHash: { type: String, required: true, select: false },
    status: { type: String, enum: ['pending', 'completed', 'expired', 'revoked'], default: 'pending', index: true },
    expiresAt: { type: Date, required: true, index: true },
    challenge: { type: String, default: null, select: false },
    challengeExpiresAt: { type: Date, default: null, select: false },
    personalInfoHash: { type: String, default: null, select: false },
    proposed: {
        shares: { type: Number, min: 0, default: 0 },
        ownershipPercent: { type: Number, min: 0, max: 100, default: 0 },
        votingPercent: { type: Number, min: 0, max: 100, default: 0 }
    },
    completedAt: { type: Date, default: null },
    shareholderId: { type: mongoose.Schema.Types.ObjectId, default: null }
}, { timestamps: true });

shareholderInvitationSchema.index({ company: 1, email: 1, status: 1 });
module.exports = mongoose.model('ShareholderInvitation', shareholderInvitationSchema);
