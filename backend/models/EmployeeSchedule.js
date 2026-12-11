const mongoose = require('mongoose');

const schema = new mongoose.Schema({
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    branch: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', required: true, index: true },
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    weekday: { type: Number, required: true, min: 0, max: 6 },
    startTime: { type: String, required: true, match: /^([01]\d|2[0-3]):[0-5]\d$/ },
    endTime: { type: String, required: true, match: /^([01]\d|2[0-3]):[0-5]\d$/ },
    activeFrom: { type: Date, default: null },
    activeUntil: { type: Date, default: null },
    isActive: { type: Boolean, default: true, index: true },
    notes: { type: String, default: '', maxlength: 500 }
}, { timestamps: true });

schema.index({ company: 1, branch: 1, employee: 1, weekday: 1, activeFrom: 1 });
schema.index({ company: 1, branch: 1, isActive: 1, activeFrom: 1, activeUntil: 1 });
module.exports = mongoose.model('EmployeeSchedule', schema);
