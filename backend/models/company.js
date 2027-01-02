/**
 * Company Model
 * Top-level tenant. Owns branches, warehouses, users, and all data.
 */
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const MAX_EMPLOYERS = 3;
const DEFAULT_ROLE_LIMITS = Object.freeze({ manager: 5, cashier: 10, shop_buyer: 10, stock: 10, main_stock: 3, sales: 20, accounting: 10, none: 100 });

const companySchema = new mongoose.Schema({
    primaryEmployer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    governance: {
        structure: { type: String, enum: ['private', 'joint_stock'], default: 'private' },
        shareholders: [{
            name: { type: String, required: true, trim: true, maxlength: 120 },
            email: { type: String, trim: true, lowercase: true, maxlength: 160, default: '' },
            phone: { type: String, trim: true, maxlength: 40, default: '' },
            address: { type: String, trim: true, maxlength: 500, default: '' },
            identificationReference: { type: String, trim: true, maxlength: 120, default: '' },
            shares: { type: Number, min: 0, default: 0 },
            ownershipPercent: { type: Number, min: 0, max: 100, default: 0 },
            votingPercent: { type: Number, min: 0, max: 100, default: 0 },
            signedAt: { type: Date, default: null },
            signatureCredentialId: { type: String, default: '', maxlength: 300 },
            signatureDeviceType: { type: String, default: '', maxlength: 80 },
            signatureUserVerified: { type: Boolean, default: false }
        }],
        updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
        updatedAt: { type: Date, default: null }
    },
    // ============ Identity ============
    name: {
        type: String,
        required: [true, 'Company name is required'],
        unique: true,
        trim: true,
        minlength: [2, 'Company name too short'],
        maxlength: [100, 'Company name cannot exceed 100 characters']
    },
    email: {
        type: String,
        required: [true, 'Company email is required'],
        unique: true,
        lowercase: true,
        trim: true
    },
    phone: {
        type: String,
        required: [true, 'Company phone is required'],
        trim: true
    },

    // ============ Auth ============
    password: {
        type: String,
        required: [true, 'Company password is required'],
        minlength: [8, 'Password must be at least 8 characters'],
        select: false  // never returned by default
    },
    // Optional employer-controlled password for financial reports/accounting.
    // Kept separate from both the company login password and user passwords.
    reportAccountingSecurityPassword: { type: String, select: false, default: '' },

    // ============ Address ============
    address: {
        street: { type: String, default: '' },
        city: { type: String, default: '' },
        state: { type: String, default: '' },
        zipCode: { type: String, default: '' },
        country: { type: String, default: 'Cameroon' }
    },

    // ============ Settings ============
    settings: {
        currency: { type: String, default: 'XAF' },
        timezone: { type: String, default: 'Africa/Douala' },
        workingHours: {
            start: { type: String, default: '08:00' },
            end: { type: String, default: '17:00' }
        },
        attendance: {
            method: { type: String, enum: ['phone', 'biometric', 'both'], default: 'phone' },
            latitude: { type: Number, min: -90, max: 90, default: null },
            longitude: { type: Number, min: -180, max: 180, default: null },
            radiusMeters: { type: Number, min: 10, max: 10000, default: 150 },
            requireLocation: { type: Boolean, default: false },
            blockSharedPhone: { type: Boolean, default: true }
        },
        workingDays: {
            type: [String],
            default: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']
        },
        holidays: [{ date: { type: Date, required: true }, name: { type: String, default: '', maxlength: 120 } }],
        autoDeductAbsence: { type: Boolean, default: true },
        absenceDeductionMode: { type: String, enum: ['percentage', 'fixed'], default: 'percentage' },
        absenceDeductionRate: { type: Number, default: 0.1, min: 0, max: 1 },
        absenceDeductionAmount: { type: Number, default: 0, min: 0 },
        autoDeductLate: { type: Boolean, default: true },
        lateDeductionMode: { type: String, enum: ['percentage', 'fixed'], default: 'percentage' },
        lateDeductionRate: { type: Number, default: 0.5 },  // % of daily rate per hour late
        lateDeductionAmount: { type: Number, default: 0, min: 0 },
        lateGraceMinutes: { type: Number, default: 15 },     // grace period before deducting
        autoDeductEarlyDeparture: { type: Boolean, default: false },
        earlyDepartureDeductionMode: { type: String, enum: ['percentage', 'fixed'], default: 'percentage' },
        earlyDepartureDeductionRate: { type: Number, default: 0, min: 0, max: 1 },
        earlyDepartureDeductionAmount: { type: Number, default: 0, min: 0 },
        earlyDepartureGraceMinutes: { type: Number, default: 0, min: 0, max: 240 },
        // Receipt rules
        receiptWhatsAppThreshold: {
            type: Number,
            default: 50000,
            min: 0
        },

        // Advance rules
        advanceManagerLimit: {
            type: Number,
            default: 50000,
            min: 0
        },
        advanceMonthlyCap: {
            type: Number,
            default: 100000,
            min: 0
        },
        advanceBaseSalaryPercent: {
            type: Number,
            default: 50,
            min: 0,
            max: 100
        },
        // Generic payroll rules. Rates default to zero because jurisdiction and
        // employment contracts must be supplied by the company; zero means no
        // automatic statutory deduction is applied.
        payrollRules: {
            overtimeMultiplier: { type: Number, default: 1.5, min: 0, max: 10 },
            taxEnabled: { type: Boolean, default: false },
            taxRate: { type: Number, default: 0, min: 0, max: 1 },
            pensionEnabled: { type: Boolean, default: false },
            pensionEmployeeRate: { type: Number, default: 0, min: 0, max: 1 },
            insuranceEnabled: { type: Boolean, default: false },
            insuranceEmployeeRate: { type: Number, default: 0, min: 0, max: 1 }
        },

        // Open/close times
        openTime: { type: String, default: '08:00' },
        closeTime: { type: String, default: '20:00' },

        // End of day report
        endOfDayReportTime: { type: String, default: '22:00' },
        endOfDayManagerSections: {
            type: [{ type: String, enum: ['goodsBought', 'attendance', 'cashier', 'transfers', 'inventoryAlerts', 'faultyGoods', 'aiInsights'] }],
            default: ['goodsBought', 'attendance', 'cashier', 'transfers', 'inventoryAlerts', 'faultyGoods']
        },
        managerAccess: {
            warehouses: { type: Boolean, default: false },
            users: { type: Boolean, default: false },
            taskPermissions: { type: Boolean, default: false },
            applications: { type: Boolean, default: false }
        },
        reportAccountingSecurity: {
            enabled: { type: Boolean, default: false },
            scope: { type: String, enum: ['reports', 'accounting', 'both'], default: 'both' }
        },
        // Maximum active company users assigned to each employee function.
        // Zero means unlimited. Existing users are preserved if a limit is lowered.
        roleLimits: {
            manager: { type: Number, default: DEFAULT_ROLE_LIMITS.manager, min: 0, max: 100000 },
            cashier: { type: Number, default: DEFAULT_ROLE_LIMITS.cashier, min: 0, max: 100000 },
            shop_buyer: { type: Number, default: DEFAULT_ROLE_LIMITS.shop_buyer, min: 0, max: 100000 },
            stock: { type: Number, default: DEFAULT_ROLE_LIMITS.stock, min: 0, max: 100000 },
            main_stock: { type: Number, default: DEFAULT_ROLE_LIMITS.main_stock, min: 0, max: 100000 },
            sales: { type: Number, default: DEFAULT_ROLE_LIMITS.sales, min: 0, max: 100000 },
            accounting: { type: Number, default: DEFAULT_ROLE_LIMITS.accounting, min: 0, max: 100000 },
            none: { type: Number, default: DEFAULT_ROLE_LIMITS.none, min: 0, max: 100000 }
        }
    },
    whatsappIntegration: {
        phoneNumberId: { type: String, default: '' },
        monitoredGroupIds: { type: [String], default: [] },
        groupAnalysisEnabled: { type: Boolean, default: false }
    },

    // ============ Features (toggles) ============
    features: {
        ai: { type: Boolean, default: true },
        ai_general_manager: { type: Boolean, default: false },
        whatsapp: { type: Boolean, default: false },
        sync: { type: Boolean, default: true },
        inventoryMode: { type: Boolean, default: true },
        customerWhatsApp: { type: Boolean, default: false },
        multiCurrency: { type: Boolean, default: false },
        local_server: { type: Boolean, default: false }
    },
    aiServices: { type: [String], default: [] },

    // ============ Customization ============
    customCategories: [{
        name: { type: String, required: true },
        isActive: { type: Boolean, default: true }
    }],
    customUnits: [{
        name: { type: String, required: true },
        isActive: { type: Boolean, default: true }
    }],

    // Custom receipt template
    receiptTemplate: {
        logoUrl: { type: String, default: null },
        footerText: { type: String, default: 'Thank you for your business!' },
        showTax: { type: Boolean, default: true },
        showDiscount: { type: Boolean, default: true }
    },

    // ============ Status ============
    isActive: {
        type: Boolean,
        default: true
    },
    isOnboarding: {
        type: Boolean,
        default: true  // new company = onboarding mode
    },

    // ============ Metadata ============
    createdAt: {
        type: Date,
        default: Date.now
    },
    updatedAt: {
        type: Date,
        default: Date.now
    }
});

// ============================================================
// Indexes
// ============================================================
companySchema.index({ isActive: 1 });

// ============================================================
// Pre-save: hash password
// ============================================================
companySchema.pre('save', async function (next) {
    if (!this.isModified('password')) return next();
    if (/^\$2[aby]\$\d{2}\$/.test(String(this.password))) return next();

    try {
        const salt = await bcrypt.genSalt(12);
        this.password = await bcrypt.hash(this.password, salt);
        next();
    } catch (err) {
        next(err);
    }
});

// ============================================================
// Pre-save: update timestamp
// ============================================================
companySchema.pre('save', function (next) {
    this.updatedAt = Date.now();
    next();
});

// ============================================================
// Method: compare password
// ============================================================
companySchema.methods.comparePassword = async function (candidatePassword) {
    return bcrypt.compare(candidatePassword, this.password);
};

// ============================================================
// Static: enforce max employers per company
// Called from User.create() as a pre-save check
// (User model will call Company.canAddEmployer)
// ============================================================
companySchema.statics.canAddEmployer = async function (companyId) {
    const User = mongoose.model('User');
    const count = await User.countDocuments({
        company: companyId,
        role: 'employer',
        isActive: true
    });
    return count < MAX_EMPLOYERS;
};

// ============================================================
// Virtual: employer count (for reporting)
// ============================================================
companySchema.virtual('maxEmployers').get(function () {
    return MAX_EMPLOYERS;
});

// ============================================================
// Ensure virtuals appear in JSON
// ============================================================
companySchema.set('toJSON', { virtuals: true });
companySchema.set('toObject', { virtuals: true });

// ============================================================
// Expose constant
// ============================================================
companySchema.statics.MAX_EMPLOYERS = MAX_EMPLOYERS;
companySchema.statics.DEFAULT_ROLE_LIMITS = DEFAULT_ROLE_LIMITS;

module.exports = mongoose.model('Company', companySchema);
