const mongoose = require('mongoose');

const schema = new mongoose.Schema({
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    branch: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', required: true },
    currency: { type: String, required: true, uppercase: true, trim: true, maxlength: 3 },
    closingRate: { type: Number, required: true, min: 0.00000001 },
    effectiveDate: { type: Date, required: true },
    journalEntry: { type: mongoose.Schema.Types.ObjectId, ref: 'JournalEntry', required: true },
    totalAdjustment: { type: Number, required: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
}, { timestamps: true });

schema.index({ company: 1, currency: 1, effectiveDate: 1 }, { unique: true });
module.exports = mongoose.model('CurrencyRevaluation', schema);
