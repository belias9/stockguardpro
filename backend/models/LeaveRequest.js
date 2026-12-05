const mongoose = require('mongoose');

const leaveRequestSchema = new mongoose.Schema({
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    branch: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', required: true, index: true },
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    requestType: { type: String, enum: ['leave', 'late_permission'], required: true, default: 'leave' },
    leaveType: { type: String, enum: ['annual', 'sick', 'unpaid', 'personal', 'other'], default: 'annual' },
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    duration: { type: String, enum: ['full_day', 'half_day'], default: 'full_day' },
    // Late-arrival permissions are time-based and intentionally have zero leave days.
    dayCount: { type: Number, required: true, min: 0 },
    expectedArrivalTime: { type: String, default: null, match: /^([01]\d|2[0-3]):[0-5]\d$/ },
    reason: { type: String, required: true, trim: true, maxlength: 1500 },
    status: { type: String, enum: ['pending', 'approved', 'denied', 'cancelled'], default: 'pending', index: true },
    decisionBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    decisionAt: Date,
    decisionNote: { type: String, default: '', maxlength: 1000 }
}, { timestamps: true });

leaveRequestSchema.index({ company: 1, employee: 1, status: 1, startDate: 1, endDate: 1 });
leaveRequestSchema.index({ company: 1, branch: 1, status: 1, createdAt: -1 });
module.exports = mongoose.model('LeaveRequest', leaveRequestSchema);
