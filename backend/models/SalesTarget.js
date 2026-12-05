const mongoose = require('mongoose');

const schema = new mongoose.Schema({
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    branch: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', default: null, index: true },
    period: { type: String, required: true, match: /^\d{4}-(0[1-9]|1[0-2])$/ },
    revenue: { type: Number, min: 0, default: null },
    receipts: { type: Number, min: 0, default: null },
    grossProfit: { type: Number, min: 0, default: null },
    setBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    notes: { type: String, default: '', maxlength: 500 }
}, { timestamps: true });

schema.index({ company: 1, branch: 1, period: 1 }, { unique: true });
module.exports = mongoose.model('SalesTarget', schema);
