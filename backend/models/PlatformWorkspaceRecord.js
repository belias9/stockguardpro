const mongoose = require('mongoose');

// Platform operations metadata only. Never put company transactions or archives here.
const schema = new mongoose.Schema({
    kind: { type: String, enum: ['support_ticket', 'announcement', 'feature_flag', 'integration', 'incident', 'release', 'api_client', 'data_request', 'feedback'], required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 180 },
    body: { type: String, default: '', maxlength: 12000 },
    status: { type: String, default: 'open', maxlength: 40, index: true },
    priority: { type: String, enum: ['low', 'normal', 'high', 'critical'], default: 'normal' },
    category: { type: String, default: '', maxlength: 80 },
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', default: null, index: true },
    assignedTo: { type: mongoose.Schema.Types.ObjectId, ref: 'PlatformAdmin', default: null },
    visibility: { type: String, enum: ['public', 'internal'], default: 'internal' },
    target: { type: mongoose.Schema.Types.Mixed, default: {} },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
    comments: [{ authorUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, authorAdmin: { type: mongoose.Schema.Types.ObjectId, ref: 'PlatformAdmin', default: null }, authorType: { type: String, enum: ['company', 'platform'], required: true }, body: { type: String, required: true, maxlength: 4000 }, internal: { type: Boolean, default: false }, createdAt: { type: Date, default: Date.now } }],
    scheduledAt: Date,
    publishedAt: Date,
    expiresAt: Date,
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'PlatformAdmin', default: null },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'PlatformAdmin', default: null }
}, { timestamps: true, versionKey: false });
schema.index({ kind: 1, status: 1, updatedAt: -1 });
schema.index({ company: 1, kind: 1, createdAt: -1 });
module.exports = mongoose.model('PlatformWorkspaceRecord', schema);
