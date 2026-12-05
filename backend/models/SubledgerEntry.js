const mongoose = require('mongoose');

const schema = new mongoose.Schema({
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    branch: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', required: true, index: true },
    partyType: { type: String, enum: ['customer', 'supplier'], required: true, index: true },
    customer: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', default: null, index: true },
    supplierName: { type: String, trim: true, maxlength: 160, default: '' },
    supplierReference: { type: String, trim: true, maxlength: 120, default: '' },
    date: { type: Date, required: true, index: true },
    dueDate: { type: Date, default: null, index: true },
    description: { type: String, required: true, trim: true, maxlength: 500 },
    reference: { type: String, trim: true, maxlength: 120, default: '' },
    sourceType: { type: String, enum: ['manual', 'receipt', 'purchase', 'payment', 'journal'], default: 'manual' },
    sourceId: { type: mongoose.Schema.Types.ObjectId, default: null },
    currency: { type: String, trim: true, uppercase: true, default: 'XAF', maxlength: 3 },
    exchangeRate: { type: Number, min: 0.00000001, default: 1 },
    originalAmount: { type: Number, required: true, min: 0.01 },
    baseAmount: { type: Number, required: true, min: 0.01 },
    debit: { type: Number, default: 0, min: 0 },
    credit: { type: Number, default: 0, min: 0 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
}, { timestamps: true });

schema.index({ company: 1, partyType: 1, customer: 1, date: -1 });
schema.index({ company: 1, partyType: 1, dueDate: 1 });
schema.index({ company: 1, sourceType: 1, sourceId: 1 }, { unique: true, partialFilterExpression: { sourceId: { $type: 'objectId' } } });
schema.pre('validate', function(next) {
    if ((this.debit > 0) === (this.credit > 0)) return next(new Error('A subledger entry must have either a debit or credit'));
    if (Math.abs(Number(this.baseAmount) - Number(this.originalAmount) * Number(this.exchangeRate)) > 0.02) return next(new Error('Base amount must equal original amount multiplied by exchange rate'));
    next();
});

module.exports = mongoose.model('SubledgerEntry', schema);
