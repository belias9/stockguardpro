const mongoose = require('mongoose');
const schema = new mongoose.Schema({
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    status: { type: String, enum: ['open', 'closed'], default: 'open', index: true },
    closedAt: Date,
    closedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    closeReason: { type: String, default: '', maxlength: 500 },
    retainedEarningsJournal: { type: mongoose.Schema.Types.ObjectId, ref: 'JournalEntry', default: null },
    closingSummary: {
        income: { type: Number, default: 0 },
        expenses: { type: Number, default: 0 },
        netIncome: { type: Number, default: 0 },
        branchesClosed: { type: Number, default: 0 }
    }
}, { timestamps: true });
schema.index({ company: 1, startDate: 1, endDate: 1 }, { unique: true });
schema.pre('validate', function(next) { if (this.startDate && this.endDate && this.endDate < this.startDate) return next(new Error('Fiscal period end must be on or after its start')); next(); });
module.exports = mongoose.model('FiscalPeriod', schema);
