const mongoose = require('mongoose');

const schema = new mongoose.Schema({
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    branch: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    bankName: { type: String, trim: true, maxlength: 120, default: '' },
    accountNumberMasked: { type: String, trim: true, maxlength: 40, default: '' },
    ledgerAccount: { type: mongoose.Schema.Types.ObjectId, ref: 'LedgerAccount', required: true },
    ledgerAccountCode: { type: String, required: true, trim: true, uppercase: true },
    currency: { type: String, required: true, trim: true, uppercase: true, default: 'XAF', maxlength: 3 },
    openingBalance: { type: Number, default: 0 },
    isActive: { type: Boolean, default: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
}, { timestamps: true });

schema.index({ company: 1, name: 1 }, { unique: true });
module.exports = mongoose.model('BankAccount', schema);
