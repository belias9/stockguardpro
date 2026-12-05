const mongoose = require('mongoose');

const aiConfigSchema = new mongoose.Schema({
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, unique: true, index: true },
    enabled: { type: Boolean, default: true },
    provider: { type: String, enum: ['deterministic', 'openai'], default: 'deterministic' },
    managerAccess: { type: Boolean, default: false },
    automation: { type: Boolean, default: false },
    reportSchedules: {
        daily: { type: Boolean, default: false },
        weekly: { type: Boolean, default: false },
        monthly: { type: Boolean, default: false }
    },
    reportDelivery: {
        inApp: { type: Boolean, default: true },
        email: { type: Boolean, default: false },
        whatsapp: { type: Boolean, default: false },
        emailRecipients: { type: [String], default: [] }
    },
    reportScheduleHourUtc: { type: Number, default: 6, min: 0, max: 23 },
    weeklyReportDayUtc: { type: Number, default: 1, min: 0, max: 6 },
    monthlyReportDayUtc: { type: Number, default: 1, min: 1, max: 28 },
    analysisIntervalMinutes: { type: Number, default: 15, min: 5, max: 1440 },
    alertEscalationHours: { type: Number, default: 24, min: 1, max: 720 },
    memoryEnabled: { type: Boolean, default: true },
    thresholds: {
        lowStockDays: { type: Number, default: 7, min: 0, max: 365 },
        anomalyPercent: { type: Number, default: 30, min: 1, max: 1000 }
    },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    updatedAt: { type: Date, default: Date.now }
});

aiConfigSchema.pre('save', function (next) { this.updatedAt = new Date(); next(); });

module.exports = mongoose.model('AIConfig', aiConfigSchema);
