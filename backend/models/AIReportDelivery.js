const mongoose = require('mongoose');

const schema = new mongoose.Schema({
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    branch: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', default: null },
    activity: { type: mongoose.Schema.Types.ObjectId, ref: 'AIActivity', default: null },
    frequency: { type: String, enum: ['daily', 'weekly', 'monthly'], required: true },
    periodKey: { type: String, required: true },
    channel: { type: String, enum: ['email', 'whatsapp', 'in_app'], required: true },
    recipient: { type: String, default: '' },
    status: { type: String, enum: ['queued', 'awaiting_provider', 'sent', 'failed'], default: 'queued', index: true },
    providerMessageId: { type: String, default: '' },
    error: { type: String, default: '', maxlength: 1000 },
    createdAt: { type: Date, default: Date.now },
    sentAt: { type: Date, default: null }
}, { versionKey: false });

schema.index({ company: 1, frequency: 1, periodKey: 1, channel: 1, recipient: 1 }, { unique: true });
schema.index({ company: 1, branch: 1, createdAt: -1 });
schema.index({ status: 1, channel: 1, createdAt: 1 });
module.exports = mongoose.model('AIReportDelivery', schema);
