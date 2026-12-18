const mongoose = require('mongoose');

const schema = new mongoose.Schema({
    activation: { type: mongoose.Schema.Types.ObjectId, ref: 'LocalServerActivation', required: true, index: true },
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    deviceId: { type: String, required: true, trim: true, maxlength: 180 },
    firstSeenAt: { type: Date, default: Date.now },
    lastSeenAt: { type: Date, default: Date.now, index: true },
    lastSeenIp: { type: String, default: '' },
    userAgent: { type: String, default: '', maxlength: 500 },
    lastUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    blocked: { type: Boolean, default: false, index: true }
}, { timestamps: true });

schema.index({ activation: 1, deviceId: 1 }, { unique: true });
module.exports = mongoose.model('LocalServerDevice', schema);
