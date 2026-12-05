const mongoose = require('mongoose');

const schema = new mongoose.Schema({
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    date: { type: Date, required: true, index: true },
    fromCurrency: { type: String, required: true, trim: true, uppercase: true, maxlength: 3 },
    toCurrency: { type: String, required: true, trim: true, uppercase: true, maxlength: 3 },
    rate: { type: Number, required: true, min: 0.00000001 },
    source: { type: String, enum: ['manual', 'provider', 'closing'], default: 'manual' },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
}, { timestamps: true });

schema.index({ company: 1, date: -1, fromCurrency: 1, toCurrency: 1 }, { unique: true });
module.exports = mongoose.model('ExchangeRate', schema);
