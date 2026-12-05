const mongoose = require('mongoose');

const taxRateSchema = new mongoose.Schema({
    code: { type: String, required: true, trim: true, uppercase: true, maxlength: 30 },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    rate: { type: Number, required: true, min: 0, max: 100 },
    accountCode: { type: String, default: '2100', trim: true, uppercase: true },
    inclusive: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true }
}, { _id: true });

const schema = new mongoose.Schema({
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, unique: true, index: true },
    baseCurrency: { type: String, required: true, trim: true, uppercase: true, default: 'XAF', maxlength: 3 },
    reportingCurrencies: { type: [String], default: ['XAF'] },
    taxRegistrationNumber: { type: String, trim: true, maxlength: 120, default: '' },
    taxRates: { type: [taxRateSchema], default: [] },
    fiscalYearStartMonth: { type: Number, min: 1, max: 12, default: 1 },
    retainedEarningsAccountCode: { type: String, trim: true, uppercase: true, default: '3900' },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
}, { timestamps: true });

module.exports = mongoose.model('AccountingConfig', schema);
