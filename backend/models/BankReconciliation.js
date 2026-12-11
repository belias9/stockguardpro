const mongoose = require('mongoose');
const statementLineSchema = new mongoose.Schema({
    date: { type: Date, required: true },
    description: { type: String, trim: true, maxlength: 300, default: '' },
    reference: { type: String, trim: true, maxlength: 120, default: '' },
    amount: { type: Number, required: true },
    matchedJournalEntry: { type: mongoose.Schema.Types.ObjectId, ref: 'JournalEntry', default: null },
    matchMethod: { type: String, enum: ['automatic', 'manual'], default: 'automatic' }
}, { _id: true });

const schema = new mongoose.Schema({
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    bankAccount: { type: mongoose.Schema.Types.ObjectId, ref: 'BankAccount', required: true, index: true },
    statementStart: { type: Date, required: true },
    statementEnd: { type: Date, required: true },
    openingBalance: { type: Number, required: true },
    closingBalance: { type: Number, required: true },
    journalEntries: [{ type: mongoose.Schema.Types.ObjectId, ref: 'JournalEntry' }],
    statementLines: { type: [statementLineSchema], default: [] },
    statementMovement: { type: Number, default: 0 },
    statementDifference: { type: Number, default: 0 },
    unmatchedStatementLines: { type: Number, default: 0, min: 0 },
    matchedMovement: { type: Number, default: 0 },
    difference: { type: Number, default: 0 },
    status: { type: String, enum: ['draft', 'reconciled'], default: 'draft', index: true },
    notes: { type: String, trim: true, maxlength: 500, default: '' },
    reconciledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reconciledAt: { type: Date, default: null }
}, { timestamps: true });

schema.index({ company: 1, bankAccount: 1, statementStart: 1, statementEnd: 1 }, { unique: true });
module.exports = mongoose.model('BankReconciliation', schema);
