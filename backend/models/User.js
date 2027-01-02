/**
 * User Model (Employers & Employees)
 * Multi-role, branch-scoped, biometric-enabled.
 * The single most security-critical model in the system.
 */
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

// ============================================================
// Constants
// ============================================================
const ROLES = ['employer', 'employee'];

const EMPLOYEE_FUNCTIONS = [
    'manager',
    'cashier',
    'shop_buyer',
    'stock',
    'main_stock',
    'sales',
    'accounting',
    'none'
];

const MAX_EMPLOYERS_PER_COMPANY = 3;
const MAX_LOGIN_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes
const ROLE_LIMIT_ERROR = 'ROLE_LIMIT_REACHED';

// ============================================================
// Schema
// ============================================================
const userSchema = new mongoose.Schema({
    // ============ Tenant ============
    company: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Company',
        required: [true, 'Company is required'],
        index: true
    },
    branch: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Branch',
        default: null,
        index: true
        // null only for employers (company-wide)
        // required for employees (validated in pre-validate)
    },
    // Additional branches a manager may supervise. `branch` remains the
    // employee's primary/home branch for backwards compatibility.
    managedBranches: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Branch' }],
    // Warehouses this employee is responsible for (managers/stock personnel).
    assignedWarehouses: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Warehouse' }],

    // ============ Identity ============
    firstName: {
        type: String,
        required: [true, 'First name is required'],
        trim: true,
        maxlength: [50, 'First name cannot exceed 50 characters']
    },
    lastName: {
        type: String,
        required: [true, 'Last name is required'],
        trim: true,
        maxlength: [50, 'Last name cannot exceed 50 characters']
    },
    email: {
        type: String,
        required: [true, 'Email is required'],
        lowercase: true,
        trim: true
        // Unique per company (compound index)
    },
    phone: {
        type: String,
        required: [true, 'Phone is required'],
        trim: true
    },
    preferredLanguage: { type: String, default: 'en', maxlength: 10, match: /^[a-z]{2,10}(-[a-z]{2,10})?$/i },

    // ============ Auth ============
    password: {
        type: String,
        required: [true, 'Password is required'],
        minlength: [8, 'Password must be at least 8 characters'],
        select: false
    },

    // ============ Role ============
    role: {
        type: String,
        enum: {
            values: ROLES,
            message: 'Role must be either employer or employee'
        },
        required: [true, 'Role is required']
    },

    // ============ Multi-role (employees only) ============
    roles: {
        type: [String],
        enum: {
            values: EMPLOYEE_FUNCTIONS,
            message: 'Invalid function in roles array'
        },
        default: []
        // For employees: list of functions assigned by employer
        // For employers: ignored (empty)
    },
    activeRoles: {
        type: [String],
        enum: {
            values: EMPLOYEE_FUNCTIONS,
            message: 'Invalid function in activeRoles array'
        },
        default: []
        // Currently active roles â€” subset of roles
        // Role can be assigned (in roles) but paused (not in activeRoles)
    },
    // Employer granted task permissions. Approval-required permissions create
    // controlled work: the assignee submits it and the employer/approver decides.
    delegatedPermissions: [{
        key: { type: String, required: true },
        enabled: { type: Boolean, default: true },
        requiresApproval: { type: Boolean, default: false },
        approver: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
        grantedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        grantedAt: { type: Date, default: Date.now }
    }],
    employerPermissions: [{ type: String, enum: ['governance', 'people', 'workforce', 'accounting', 'inventory', 'operations', 'communications', 'analytics', 'administration'] }],

    // ============ Employee ID ============
    employeeId: {
        type: String,
        trim: true
        // Unique per company (compound index)
        // Format: EMP-0001, EMP-0002, etc.
    },

    // ============ Salary (base) ============
        baseSalary: {
        type: Number,
        default: 0,
        min: [0, 'Base salary cannot be negative']
    },
    // Company advances/debts that are automatically deducted from salary.
    companyDebts: [{
        title: { type: String, required: true, trim: true, maxlength: 160 },
        reason: { type: String, default: '', maxlength: 500 },
        originalAmount: { type: Number, required: true, min: 0 },
        remainingAmount: { type: Number, required: true, min: 0 },
        monthlyDeduction: { type: Number, required: true, min: 0 },
        createdAt: { type: Date, default: Date.now },
        createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        status: { type: String, enum: ['active', 'paid', 'disputed'], default: 'active' },
        disputeReason: { type: String, default: '' },
        disputedAt: { type: Date, default: null }
    }],

    // âœ… ADD THIS:
    isMainStock: {
        type: Boolean,
        default: false
        // Employer marks one or more stock employees as main stock personnel.
        // Main stock sees cost prices and can dispatch; assistants don't.
    },

    // ============ Biometrics ============
    fingerprintTemplate: {
        type: String,
        select: false  // never returned by default
        // bcrypt hash of template (never raw)
    },
    faceTemplate: {
        type: String,
        select: false
    },
    biometricsEnrolledAt: {
        type: Date,
        default: null
    },
    biometricsDevice: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Device',
        default: null
    },
    passkeys: [{
        credentialId: { type: String, required: true },
        publicKey: { type: String, required: true, select: false },
        attendanceDevice: { type: mongoose.Schema.Types.ObjectId, ref: 'Device', default: null },
        enrollmentMode: { type: String, enum: ['personal', 'shared_phone'], default: 'personal' },
        counter: { type: Number, default: 0 },
        transports: [{ type: String }],
        deviceType: { type: String, default: 'unknown' },
        backedUp: { type: Boolean, default: false },
        createdAt: { type: Date, default: Date.now },
        lastUsedAt: { type: Date, default: null }
    }],
    passkeyChallenge: { type: String, select: false },
    passkeyChallengePurpose: { type: String, enum: ['register', 'clock_in', 'clock_out', 'policy_ack', 'shared_register', 'kiosk_clock_in', 'kiosk_clock_out', null], default: null, select: false },
    passkeyChallengeContext: { type: String, default: null, select: false },
    passkeyChallengeExpiresAt: { type: Date, select: false },

    // ============ Account status ============
    isActive: {
        type: Boolean,
        default: true
    },
    accountClosed: {
        type: Boolean,
        default: false
    },
    closedAt: {
        type: Date,
        default: null
    },
    closedReason: {
        type: String,
        default: null
    },
    syncOrigin: { type: String, enum: ['cloud', 'local'], default: 'cloud', index: true },
    syncLastPushedAt: { type: Date, default: null },

    // ============ Login tracking ============
    lastLogin: {
        type: Date,
        default: null
    },
    lastLoginIp: {
        type: String,
        default: null
    },
        lastLoginIp: {
        type: String,
        default: null
    },

    // âœ… ADD THESE:
    emailVerified: {
        type: Boolean,
        default: true
        // Default true for backward compat â€” new users get false
    },
    verificationToken: { type: String, select: false },
    verificationTokenExpires: { type: Date, select: false },
    verificationCode: { type: String, select: false },
    verificationCodeExpires: { type: Date, select: false },
    
    resetToken: { type: String, select: false },
    resetTokenExpires: { type: Date, select: false },
    
    passwordChangedAt: { type: Date, default: null },
    loginAttempts: {
        type: Number,
        default: 0,
        select: false
    },
    lockUntil: {
        type: Date,
        default: null,
        select: false
    },

    // ============ Profile ============
    avatar: {
        type: String,
        default: null
    },

    // ============ Metadata ============
    createdBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        default: null
    },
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
// Unique: email per company
userSchema.index({ company: 1, email: 1 }, { unique: true });

// Unique: employee ID per company â€” only when employeeId is actually set
userSchema.index(
    { company: 1, employeeId: 1 },
    {
        unique: true,
        partialFilterExpression: { employeeId: { $type: 'string' } }
    }
);

// Query: active users in company
userSchema.index({ company: 1, isActive: 1, accountClosed: 1 });

// Query: users in branch
userSchema.index({ branch: 1, isActive: 1 });

// Query: users by role
userSchema.index({ company: 1, role: 1, isActive: 1 });

// Query: users by function (for finding all cashiers, etc.)
userSchema.index({ company: 1, activeRoles: 1 });

// ============================================================
// Pre-validate: enforce branch requirement for employees
// ============================================================
userSchema.pre('validate', function (next) {
    if (this.role === 'employee' && !this.branch) {
        return next(new Error('Employees must be assigned to a branch'));
    }

    // Employer's activeRoles must be empty
    if (this.role === 'employer') {
        this.roles = [];
        this.activeRoles = [];
    }

    // activeRoles must be a subset of roles
    if (this.activeRoles && this.roles) {
        const invalid = this.activeRoles.filter(r => !this.roles.includes(r));
        if (invalid.length > 0) {
            return next(new Error(`activeRoles contains functions not in roles: ${invalid.join(', ')}`));
        }
    }

    next();
});

// ============================================================
// Pre-save: hash password
// ============================================================
userSchema.pre('save', async function (next) {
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
// Pre-save: enforce company role capacities
// ============================================================
userSchema.pre('save', async function (next) {
    if (this.role !== 'employee' || (!this.isNew && !this.isModified('roles') && !this.isModified('isActive') && !this.isModified('accountClosed'))) return next();
    try {
        const Company = require('./company');
        const company = await Company.findById(this.company).select('settings.roleLimits').lean();
        const defaults = Company.DEFAULT_ROLE_LIMITS || { manager: 5, cashier: 10, shop_buyer: 10, stock: 10, main_stock: 3, sales: 20, accounting: 10, none: 100 };
        const limits = { ...defaults, ...(company?.settings?.roleLimits || {}) };
        const assignedRoles = [...new Set(this.roles || [])];
        for (const role of assignedRoles) {
            const limit = Number(limits[role] ?? 0);
            if (!limit || !this.isActive || this.accountClosed) continue;
            const count = await this.constructor.countDocuments({ company: this.company, _id: { $ne: this._id }, role: 'employee', isActive: true, accountClosed: { $ne: true }, roles: role });
            if (count >= limit) {
                const error = new Error(`Maximum of ${limit} active users for the '${role}' role has been reached`);
                error.status = 409;
                error.code = ROLE_LIMIT_ERROR;
                return next(error);
            }
        }
        next();
    } catch (err) { next(err); }
});

// ============================================================
// Pre-save: enforce max 3 employers per company
// ============================================================
userSchema.pre('save', async function (next) {
    if (!this.isNew || this.role !== 'employer') return next();

    try {
        const count = await this.constructor.countDocuments({
            company: this.company,
            role: 'employer',
            isActive: true
        });

        if (count >= MAX_EMPLOYERS_PER_COMPANY) {
            return next(new Error(
                `Maximum of ${MAX_EMPLOYERS_PER_COMPANY} employers per company reached`
            ));
        }

        next();
    } catch (err) {
        next(err);
    }
});

// ============================================================
// Pre-save: auto-generate employeeId for employees
// ============================================================
userSchema.pre('save', async function (next) {
    if (!this.isNew || this.role !== 'employee' || this.employeeId) {
        return next();
    }

    try {
        const used = await this.constructor.find({ company: this.company, employeeId: /^EMP-\d+$/ }).select('employeeId').lean();
        let candidate = used.reduce((max, row) => Math.max(max, Number(String(row.employeeId || '').slice(4)) || 0), 0) + 1;
        while (await this.constructor.exists({ company: this.company, employeeId: `EMP-${String(candidate).padStart(4, '0')}` })) candidate += 1;
        this.employeeId = `EMP-${String(candidate).padStart(4, '0')}`;
        next();
    } catch (err) {
        next(err);
    }
});

// ============================================================
// Pre-save: update timestamp
// ============================================================
userSchema.pre('save', function (next) {
    this.updatedAt = Date.now();
    next();
});

// ============================================================
// Method: compare password
// ============================================================
userSchema.methods.comparePassword = async function (candidatePassword) {
    return bcrypt.compare(candidatePassword, this.password);
};

// ============================================================
// Method: check if account is locked
// ============================================================
userSchema.methods.isLocked = function () {
    return this.lockUntil && this.lockUntil > Date.now();
};

// ============================================================
// Method: increment login attempts (with lockout)
// ============================================================
userSchema.methods.incLoginAttempts = async function () {
    // If lock has expired, reset
    if (this.lockUntil && this.lockUntil < Date.now()) {
        return this.updateOne({
            $set: { loginAttempts: 1 },
            $unset: { lockUntil: 1 }
        });
    }

    const updates = { $inc: { loginAttempts: 1 } };

    // Lock account if max attempts reached
    if (this.loginAttempts + 1 >= MAX_LOGIN_ATTEMPTS) {
        updates.$set = { lockUntil: Date.now() + LOCKOUT_DURATION_MS };
    }

    return this.updateOne(updates);
};

// ============================================================
// Method: reset login attempts
// ============================================================
userSchema.methods.resetLoginAttempts = function () {
    return this.updateOne({
        $set: { loginAttempts: 0, lastLogin: Date.now() },
        $unset: { lockUntil: 1 }
    });
};

// ============================================================
// Method: hash a biometric template
// ============================================================
userSchema.statics.hashBiometric = async function (rawTemplate) {
    const salt = await bcrypt.genSalt(12);
    return bcrypt.hash(rawTemplate, salt);
};

// ============================================================
// Method: verify a biometric template
// ============================================================
userSchema.methods.verifyBiometric = async function (rawTemplate, type = 'fingerprint') {
    const stored = type === 'fingerprint' ? this.fingerprintTemplate : this.faceTemplate;
    if (!stored) return false;
    return bcrypt.compare(rawTemplate, stored);
};

// ============================================================
// Method: check if user has a specific function active
// ============================================================
userSchema.methods.hasFunction = function (fn) {
    if (this.role === 'employer') return true; // Employer bypasses
    return this.activeRoles.includes(fn);
};

// ============================================================
// Method: safe public profile (no sensitive fields)
// ============================================================
userSchema.methods.toPublicJSON = function () {
    return {
        _id: this._id,
        id: this._id,
        firstName: this.firstName,
        lastName: this.lastName,
        fullName: `${this.firstName} ${this.lastName}`,
        email: this.email,
        phone: this.phone,
        preferredLanguage: this.preferredLanguage || 'en',
        role: this.role,
        roles: this.roles,
        activeRoles: this.activeRoles,
        delegatedPermissions: this.delegatedPermissions,
        employerPermissions: this.employerPermissions,
        employeeId: this.employeeId,
        branch: this.branch,
        managedBranches: this.managedBranches || [],
        assignedWarehouses: this.assignedWarehouses || [],
        company: this.company,
        isActive: this.isActive,
        accountClosed: this.accountClosed,
        lastLogin: this.lastLogin,
        avatar: this.avatar,
        baseSalary: this.baseSalary,
        companyDebts: this.companyDebts || [],
        isMainStock: this.isMainStock,
        createdAt: this.createdAt
    };
};

// ============================================================
// Virtual: full name
// ============================================================
userSchema.virtual('fullName').get(function () {
    return `${this.firstName} ${this.lastName}`.trim();
});

userSchema.set('toJSON', { virtuals: true });
userSchema.set('toObject', { virtuals: true });

// ============================================================
// Expose constants
// ============================================================
userSchema.statics.ROLES = ROLES;
userSchema.statics.EMPLOYEE_FUNCTIONS = EMPLOYEE_FUNCTIONS;
userSchema.statics.MAX_EMPLOYERS_PER_COMPANY = MAX_EMPLOYERS_PER_COMPANY;
userSchema.statics.MAX_LOGIN_ATTEMPTS = MAX_LOGIN_ATTEMPTS;
userSchema.statics.ROLE_LIMIT_ERROR = ROLE_LIMIT_ERROR;
userSchema.statics.LOCKOUT_DURATION_MS = LOCKOUT_DURATION_MS;

module.exports = mongoose.model('User', userSchema);
