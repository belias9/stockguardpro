const mongoose = require('mongoose');
const schema = new mongoose.Schema({
    name: { type: String, required: true, trim: true, maxlength: 100 },
    email: { type: String, required: true, lowercase: true, trim: true, unique: true },
    phone: { type: String, required: true, trim: true },
    address: { type: mongoose.Schema.Types.Mixed, default: {} },
    passwordHash: { type: String, required: true },
    verificationCode: { type: String, required: true, select: false },
    verificationCodeExpires: { type: Date, required: true, select: false },
    captchaVerifiedAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: true, index: { expires: 0 } }
}, { timestamps: true });
module.exports = mongoose.model('PendingRegistration', schema);
