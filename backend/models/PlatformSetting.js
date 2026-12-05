const mongoose = require('mongoose');

const platformSettingSchema = new mongoose.Schema({
    key: { type: String, unique: true, default: 'global' },
    platformName: { type: String, default: 'StockGuardPro', maxlength: 120 },
    contactEmail: { type: String, default: '', maxlength: 160 },
    supportUrl: { type: String, default: '', maxlength: 500 },
    defaultLanguage: { type: String, default: 'en', maxlength: 10 },
    supportedLanguages: { type: [String], default: ['en', 'fr'] },
    translations: { type: mongoose.Schema.Types.Mixed, default: {} },
    timezone: { type: String, default: 'UTC', maxlength: 80 },
    trialDays: { type: Number, default: 21, min: 0, max: 3650 },
    gracePeriodDays: { type: Number, default: 3, min: 0, max: 365 },
    mobileMoneyUssdCode: { type: String, default: '*126#', maxlength: 80 },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'PlatformAdmin', default: null }
}, { timestamps: true });

module.exports = mongoose.model('PlatformSetting', platformSettingSchema);
