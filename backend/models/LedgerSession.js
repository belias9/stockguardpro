const mongoose = require('mongoose');
const schema = new mongoose.Schema({
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    branch: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', default: null, index: true },
    date: { type: Date, required: true, index: true },
    status: { type: String, enum: ['open', 'closed'], default: 'open', index: true },
    closedAt: { type: Date, default: null },
    closedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    closeReason: { type: String, default: '', maxlength: 500 },
    totals: { debits: { type: Number, default: 0 }, credits: { type: Number, default: 0 }, entries: { type: Number, default: 0 } }
}, { timestamps: true });
schema.pre('validate', function(next) { if (this.date) { const d = new Date(this.date); d.setUTCHours(0, 0, 0, 0); this.date = d; } next(); });
schema.index({ company: 1, branch: 1, date: 1 }, { unique: true });
module.exports = mongoose.model('LedgerSession', schema);
