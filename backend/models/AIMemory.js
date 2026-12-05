const mongoose = require('mongoose');

const aiMemorySchema = new mongoose.Schema({
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    key: { type: String, required: true, trim: true, maxlength: 120 },
    value: { type: String, required: true, maxlength: 2000 },
    category: { type: String, enum: ['objective', 'rule', 'preference', 'context', 'decision'], default: 'context' },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    createdAt: { type: Date, default: Date.now },
    updatedAt: { type: Date, default: Date.now }
});

aiMemorySchema.index({ company: 1, key: 1 }, { unique: true });
aiMemorySchema.pre('save', function (next) { this.updatedAt = new Date(); next(); });
module.exports = mongoose.model('AIMemory', aiMemorySchema);
