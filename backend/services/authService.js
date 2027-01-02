/**
 * Auth Service — FIXED version
 */
const Company = require('../models/company');
const User = require('../models/User');
const jwt = require('jsonwebtoken');
const auditHelper = require('../utils/auditHelper');
const SubscriptionPlan = require('../models/SubscriptionPlan');
const Subscription = require('../models/Subscription');
const RefreshToken = require('../models/RefreshToken');
const PendingRegistration = require('../models/PendingRegistration');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');

async function generateTokens(user, previousToken = null) {
    const jti = crypto.randomUUID();
    const accessToken = jwt.sign(
        { id: user._id, role: user.role, companyId: user.company, branchId: user.branch || null },
        process.env.JWT_SECRET,
        { expiresIn: process.env.JWT_EXPIRE || '7d' }
    );
    const refreshToken = jwt.sign(
        { id: user._id, type: 'refresh', jti },
        process.env.JWT_REFRESH_SECRET,
        { expiresIn: process.env.JWT_REFRESH_EXPIRE || '30d' }
    );
    const refreshHash = crypto.createHash('sha256').update(refreshToken).digest('hex');
    await RefreshToken.create({ user: user._id, tokenHash: refreshHash, jti, expiresAt: new Date(Date.now() + (parseDuration(process.env.JWT_REFRESH_EXPIRE || '30d'))) });
    if (previousToken) {
        await RefreshToken.updateOne({ tokenHash: crypto.createHash('sha256').update(previousToken).digest('hex'), revokedAt: null }, { $set: { revokedAt: new Date() } });
    }
    return { accessToken, refreshToken };
}

function parseDuration(value) {
    const match = String(value).match(/^(\d+)\s*(s|m|h|d)$/i);
    if (!match) return 30 * 86400000;
    const units = { s: 1000, m: 60000, h: 3600000, d: 86400000 };
    return Number(match[1]) * units[match[2].toLowerCase()];
}

async function companyLogin(req, { name, password }) {
    const normalizedName = String(name || '').trim();
    const escapedName = normalizedName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const company = await Company.findOne({ name: new RegExp(`^${escapedName}$`, 'i') }).select('+password');

    if (!company) {
        throw { status: 401, message: 'Invalid company credentials' };
    }

    if (!company.isActive) {
        throw { status: 403, message: 'Company account is deactivated' };
    }

    const isMatch = await company.comparePassword(password);
    if (!isMatch) {
        await auditHelper.log(req, {
            action: 'LOGIN_FAILED',
            entityType: 'Company',
            entityId: company._id,
            entityName: company.name,
            company: company._id,
            result: { success: false, errorMessage: 'Wrong password' },
            severity: 'warning'
        });
        throw { status: 401, message: 'Invalid company credentials' };
    }

    await auditHelper.log(req, {
        action: 'LOGIN',
        entityType: 'Company',
        entityId: company._id,
        entityName: company.name,
        company: company._id,
        result: { success: true, statusCode: 200 }
    });

    return {
        company: {
            id: company._id,
            name: company.name,
            email: company.email,
            settings: company.settings,
            features: company.features
        }
    };
}

async function userLogin(req, { email, password, companyId }) {
    const user = await User.findOne({ email, company: companyId }).select('+password +loginAttempts +lockUntil');

    if (!user) {
        await auditHelper.log(req, {
            action: 'LOGIN_FAILED',
            entityType: 'User',
            entityName: email,
            company: companyId,
            result: { success: false, errorMessage: 'User not found' },
            severity: 'warning'
        });
        throw { status: 401, message: 'Invalid credentials' };
    }

    if (!user.isActive) {
        throw { status: 403, message: 'Account is deactivated' };
    }

    if (user.accountClosed) {
        throw { status: 403, message: 'Account is closed. Contact your employer.' };
    }
    if (user.emailVerified === false) {
        throw { status: 403, message: 'Confirm your email before signing in', code: 'EMAIL_VERIFICATION_REQUIRED' };
    }

    if (user.isLocked()) {
        const minutesLeft = Math.ceil((user.lockUntil - Date.now()) / 60000);
        throw { status: 429, message: `Account locked. Try again in ${minutesLeft} minutes.` };
    }

    const isMatch = await user.comparePassword(password);

    if (!isMatch) {
        await user.incLoginAttempts();
        await auditHelper.log(req, {
            action: 'LOGIN_FAILED',
            entityType: 'User',
            entityId: user._id,
            entityName: `${user.firstName} ${user.lastName}`,
            company: user.company,
            result: { success: false, errorMessage: 'Wrong password' },
            severity: 'warning'
        });

        const remaining = User.MAX_LOGIN_ATTEMPTS - (user.loginAttempts + 1);
        const msg = remaining > 0
            ? `Invalid credentials. ${remaining} attempt${remaining !== 1 ? 's' : ''} remaining.`
            : 'Account locked for 15 minutes due to repeated failures.';
        throw { status: 401, message: msg };
    }

    await user.resetLoginAttempts();
    user.lastLoginIp = req.ip;
    await user.save();

    const tokens = await generateTokens(user);
    const governanceCompany = user.role === 'employer' ? await Company.findById(user.company).select('primaryEmployer') : null;
    let mustAcknowledgePolicies = false;
    if (user.role === 'employee') {
        const Policy = require('../models/CompanyPolicy');
        const required = await Policy.find({ company: user.company, active: true, requiresAcknowledgment: true }).select('version acknowledgments.employee acknowledgments.version');
        mustAcknowledgePolicies = required.some(p => !p.acknowledgments.some(a => String(a.employee) === String(user._id) && a.version === p.version));
    }

    await auditHelper.log(req, {
        action: 'LOGIN',
        entityType: 'User',
        entityId: user._id,
        entityName: `${user.firstName} ${user.lastName}`,
        company: user.company,
        result: { success: true, statusCode: 200 }
    });

    const Branch = require('../models/Branch');
    const Warehouse = require('../models/Warehouse');
    const [managedBranches, managedWarehouses, assignedWarehouses] = await Promise.all([
        Branch.find({ company: user.company, isActive: true, $or: [{ manager: user._id }, { _id: { $in: user.managedBranches || [] } }] }).select('name code').lean(),
        Warehouse.find({ company: user.company, manager: user._id, isActive: true }).select('name code').lean(),
        Warehouse.find({ company: user.company, _id: { $in: user.assignedWarehouses || [] }, isActive: true }).select('name code branch').lean()
    ]);

    return {
        ...tokens,
        user: {
            id: user._id,
            firstName: user.firstName,
            lastName: user.lastName,
            fullName: `${user.firstName} ${user.lastName}`,
            email: user.email,
            role: user.role,
            roles: user.roles,
            activeRoles: user.activeRoles,
            employeeId: user.employeeId,
            branch: user.branch,
            managedBranches,
            managedWarehouses,
            assignedWarehouses,
            company: user.company,
            baseSalary: user.baseSalary
            ,employerPermissions: user.employerPermissions || [],
            isPrimaryEmployer: user.role === 'employer' ? String(governanceCompany?.primaryEmployer) === String(user._id) : false,
            mustAcknowledgePolicies
        }
    };
}

async function reauthenticate(req, password) {
    const user = await User.findById(req.user._id).select('+password');
    if (!user || !(await user.comparePassword(String(password || '')))) throw { status: 401, message: 'Incorrect password' };
    const token = jwt.sign({ id: user._id, companyId: user.company, purpose: 'sensitive_reauth' }, process.env.JWT_SECRET, { expiresIn: '10m' });
    await auditHelper.log(req, { action: 'SENSITIVE_REAUTH_SUCCESS', entityType: 'User', entityId: user._id, entityName: `${user.firstName} ${user.lastName}` });
    return { reauthToken: token, expiresIn: 600 };
}

async function refreshToken(req, token) {
    if (!token) throw { status: 401, message: 'No refresh token' };
    let decoded;
    try {
        decoded = jwt.verify(token, process.env.JWT_REFRESH_SECRET);
    } catch (err) {
        throw { status: 401, message: 'Invalid or expired refresh token' };
    }
    if (decoded.type !== 'refresh') throw { status: 401, message: 'Invalid token type' };

    const user = await User.findById(decoded.id);
    if (!user || !user.isActive || user.accountClosed) {
        throw { status: 401, message: 'Account not accessible' };
    }
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const stored = await RefreshToken.findOneAndUpdate(
        { user: decoded.id, tokenHash, revokedAt: null, expiresAt: { $gt: new Date() } },
        { $set: { revokedAt: new Date() } },
        { new: true }
    );
    if (!stored) throw { status: 401, message: 'Refresh token has been revoked or already used' };
    const tokens = await generateTokens(user);
    return tokens;
}

async function registerCompany(req, { name, email, phone, password, address }) {
    const existing = await Company.findOne({ $or: [{ name }, { email }] });
    if (existing) throw { status: 400, message: 'Company with this name or email already exists' };
    const normalizedEmail = String(email).toLowerCase();
    const pendingRegistration = await PendingRegistration.findOne({ email: normalizedEmail }).select('_id');
    if (pendingRegistration && process.env.REQUIRE_EMAIL_VERIFICATION === 'true') {
        throw { status: 400, message: 'A registration is already pending for this email. Use resend code or wait for it to expire.' };
    }
    // Email verification is temporarily disabled. Remove only the abandoned
    // pending registration for this exact email so it cannot block CAPTCHA-only
    // registration. Pending records are never company accounts.
    if (pendingRegistration) await PendingRegistration.deleteOne({ _id: pendingRegistration._id });
    const code = String(crypto.randomInt(100000, 1000000));
    const pending = await PendingRegistration.create({ name, email: normalizedEmail, phone, address: address || {}, passwordHash: await bcrypt.hash(password, 12), verificationCode: crypto.createHash('sha256').update(code).digest('hex'), verificationCodeExpires: new Date(Date.now() + 15 * 60 * 1000), expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000) });
    if (process.env.REQUIRE_EMAIL_VERIFICATION === 'true') {
        await sendRegistrationCodeEmail(pending.email, 'there', pending.name, code);
    } else {
        const verified = await verifyEmailCode(req, normalizedEmail, code);
        return userLogin(req, { email: normalizedEmail, password, companyId: verified.companyId });
    }
    return {
        verificationRequired: true,
        message: 'Complete email confirmation to create the company account.',
        registration: { email: pending.email }
    };
}

async function verifyCaptcha(req, token) {
    if (process.env.REQUIRE_CAPTCHA !== 'true') return true;
    const secret = process.env.CAPTCHA_SECRET_KEY;
    const sitekey = process.env.CAPTCHA_SITE_KEY;
    const provider = String(process.env.CAPTCHA_PROVIDER || 'hcaptcha').toLowerCase();
    const verifyUrl = process.env.CAPTCHA_VERIFY_URL || 'https://api.hcaptcha.com/siteverify';
    if (!secret || !sitekey || !token) throw { status: 503, message: 'CAPTCHA is not configured. Add the CAPTCHA keys before enabling registration.' };
    try {
        const body = new URLSearchParams({ secret, response: String(token) });
        if (provider === 'hcaptcha') body.set('sitekey', sitekey);
        if (req.ip) body.set('remoteip', req.ip);
        const response = await fetch(verifyUrl, { method: 'POST', body, signal: AbortSignal.timeout(10000) });
        const result = await response.json();
        if (!response.ok || result?.success !== true) throw { status: 400, message: 'CAPTCHA verification failed. Please try again.' };
        return true;
    } catch (error) {
        if (error?.status) throw error;
        throw { status: 503, message: 'CAPTCHA verification is temporarily unavailable. Please try again.' };
    }
}

async function sendVerificationCode(req, userId) {
    const emailService = require('../utils/emailService');
    const crypto = require('crypto');
    const user = await User.findById(userId).select('+verificationCode +verificationCodeExpires');
    if (!user) throw { status: 404, message: 'User not found' };
    if (user.emailVerified) return { success: true, message: 'Email already verified' };
    const code = String(crypto.randomInt(100000, 1000000));
    user.verificationCode = crypto.createHash('sha256').update(code).digest('hex');
    user.verificationCodeExpires = new Date(Date.now() + 15 * 60 * 1000);
    await user.save();
    const company = await Company.findById(user.company).select('name').lean();
    const companyName = company?.name || 'your company';
    await emailService.send({
        to: user.email,
        subject: 'StockGuardPro — Your email confirmation code',
        html: `<!doctype html><html><body style="margin:0;background:#f4f7fb;font-family:Arial,sans-serif;color:#172033"><div style="max-width:560px;margin:32px auto;background:#fff;border:1px solid #e4e9f2;border-radius:14px;overflow:hidden"><div style="padding:24px;background:#123b62;color:#fff"><h1 style="margin:0;font-size:22px">StockGuardPro</h1><p style="margin:8px 0 0;color:#dbeafe">Secure company operations</p></div><div style="padding:30px"><p>Hello ${String(user.firstName || 'there').replace(/[&<>"']/g, '')},</p><p>Confirm the email address for <strong>${String(companyName).replace(/[&<>"']/g, '')}</strong> using the code below:</p><div style="margin:28px 0;padding:18px;text-align:center;background:#eef5ff;border:1px dashed #3778b8;border-radius:10px"><div style="font-size:12px;text-transform:uppercase;letter-spacing:2px;color:#52657d">Confirmation code</div><div style="margin-top:8px;font-size:36px;font-weight:700;letter-spacing:10px;color:#123b62">${code}</div></div><p style="color:#52657d">This code expires in 15 minutes and can be used once. If you did not start this registration, you can ignore this email.</p><p style="margin-top:28px">Thank you,<br><strong>The StockGuardPro team</strong></p></div></div></body></html>`,
        text: `Hello ${user.firstName || 'there'},\n\nYour StockGuardPro confirmation code for ${companyName} is: ${code}\n\nThis code expires in 15 minutes and can be used once. If you did not start this registration, ignore this email.`
    });
    return { success: true, message: 'Verification code sent' };
}

async function sendRegistrationCodeEmail(email, greeting, companyName, code) {
    const emailService = require('../utils/emailService');
    const safeGreeting = String(greeting || 'there').replace(/[&<>"']/g, '');
    const safeCompany = String(companyName || 'your company').replace(/[&<>"']/g, '');
    await emailService.send({
        to: email,
        subject: 'StockGuardPro - Your email confirmation code',
        html: `<h2>StockGuardPro email confirmation</h2><p>Hello ${safeGreeting},</p><p>Your confirmation code for <strong>${safeCompany}</strong> is:</p><p style="font-size:32px;font-weight:bold;letter-spacing:8px">${code}</p><p>This code expires in 15 minutes and can be used once.</p>`,
        text: `Hello ${safeGreeting},\n\nYour StockGuardPro confirmation code for ${safeCompany} is: ${code}\n\nThis code expires in 15 minutes and can be used once.`
    });
}

async function resendPendingRegistrationCode(req, email) {
    const pending = await PendingRegistration.findOne({ email: String(email).trim().toLowerCase() }).select('+verificationCode +verificationCodeExpires');
    if (!pending) return { success: true, message: 'If the registration is pending, a new code has been sent.' };
    const code = String(crypto.randomInt(100000, 1000000));
    pending.verificationCode = crypto.createHash('sha256').update(code).digest('hex');
    pending.verificationCodeExpires = new Date(Date.now() + 15 * 60 * 1000);
    await pending.save();
    await sendRegistrationCodeEmail(pending.email, 'there', pending.name, code);
    return { success: true, message: 'A new confirmation code has been sent.' };
}

async function verifyEmailCode(req, email, code) {
    const crypto = require('crypto');
    const normalizedEmail = String(email || '').trim().toLowerCase();
    const hashedCode = crypto.createHash('sha256').update(String(code || '').trim()).digest('hex');
    const pending = await PendingRegistration.findOne({ email: normalizedEmail, verificationCode: hashedCode, verificationCodeExpires: { $gt: Date.now() } }).select('+verificationCode +verificationCodeExpires');
    if (pending) {
        const existing = await Company.findOne({ $or: [{ name: pending.name }, { email: pending.email }] }).select('_id');
        if (existing) throw { status: 409, message: 'A company with this name or email already exists' };
        const businessPlan = await SubscriptionPlan.findOneAndUpdate({ key: 'business' }, { $setOnInsert: { key: 'business', name: 'Business', prices: { XAF: { monthly: 30000, annual: 300000 }, XOF: { monthly: 30000, annual: 300000 }, USD: { monthly: null, annual: null } } } }, { upsert: true, new: true, setDefaultsOnInsert: true });
        const company = await Company.create({ name: pending.name, email: pending.email, phone: pending.phone, password: pending.passwordHash, address: pending.address || {} });
        const trialStartedAt = new Date();
        await Subscription.create({ company: company._id, plan: businessPlan._id, currency: 'XAF', status: 'trial', trialStartedAt, trialEndsAt: new Date(trialStartedAt.getTime() + 21 * 86400000), accessPolicy: 'full' });
        const employer = await User.create({ company: company._id, role: 'employer', firstName: 'Admin', lastName: 'User', email: pending.email, phone: pending.phone, password: pending.passwordHash, emailVerified: true });
        company.primaryEmployer = employer._id;
        await company.save();
        await PendingRegistration.deleteOne({ _id: pending._id });
        return { success: true, companyId: company._id, message: 'Email verified and company account created successfully.' };
    }
    const user = await User.findOne({ email: normalizedEmail, verificationCode: hashedCode, verificationCodeExpires: { $gt: Date.now() } }).select('+verificationCode +verificationCodeExpires');
    if (!user) throw { status: 400, message: 'Invalid or expired verification code' };
    user.emailVerified = true;
    user.verificationCode = undefined;
    user.verificationCodeExpires = undefined;
    user.verificationToken = undefined;
    user.verificationTokenExpires = undefined;
    await user.save();
    return { success: true, message: 'Email verified successfully' };
}

async function fingerprintVerify(req, { fingerprintTemplate, deviceId, companyId, employeeId }) {
    const user = await User.findOne({ company: companyId, employeeId, isActive: true }).select('+fingerprintTemplate');
    if (!user || !user.fingerprintTemplate) throw { status: 401, message: 'Fingerprint not recognized' };

    const match = await user.verifyBiometric(fingerprintTemplate, 'fingerprint');
    if (!match) throw { status: 401, message: 'Fingerprint does not match' };

    return {
        verified: true,
        user: { id: user._id, name: `${user.firstName} ${user.lastName}`, employeeId: user.employeeId, role: user.role }
    };
}
// ============================================================
// Forgot password — send reset link
// ============================================================
async function forgotPassword(req, email) {
    const emailService = require('../utils/emailService');
    const crypto = require('crypto');
    
    const user = await User.findOne({
        email: email.toLowerCase(),
        isActive: true,
        accountClosed: false
    });
    
    // Security: always return success even if email doesn't exist
    if (!user) {
        return { success: true, message: 'If that email exists, a reset link was sent' };
    }
    
    // Generate token
    const rawToken = crypto.randomBytes(32).toString('hex');
    const hashedToken = crypto.createHash('sha256').update(rawToken).digest('hex');
    
    user.resetToken = hashedToken;
    user.resetTokenExpires = new Date(Date.now() + 60 * 60 * 1000); // 1 hour
    await user.save();
    
    // Send email (dev: console)
    const resetUrl = `${process.env.CLIENT_URL || 'http://localhost:3000'}/#reset-password/${rawToken}`;
    
    await emailService.send({
        to: user.email,
        subject: 'StockGuardPro — Password Reset',
        html: `
            <h2>Password Reset Request</h2>
            <p>Hi ${user.firstName},</p>
            <p>Click the link below to reset your password. This link expires in 1 hour.</p>
            <p><a href="${resetUrl}">${resetUrl}</a></p>
            <p>If you didn't request this, ignore this email.</p>
        `,
        text: `Reset your password: ${resetUrl}\n\nExpires in 1 hour.`
    });
    
    return { success: true, message: 'If that email exists, a reset link was sent' };
}

// ============================================================
// Reset password — verify token, set new password
// ============================================================
async function resetPassword(req, token, newPassword) {
    const crypto = require('crypto');
    
    if (!newPassword || newPassword.length < 8) {
        throw { status: 400, message: 'Password must be at least 8 characters' };
    }
    
    const hashedToken = crypto.createHash('sha256').update(token).digest('hex');
    
    const user = await User.findOne({
        resetToken: hashedToken,
        resetTokenExpires: { $gt: Date.now() }
    }).select('+resetToken +resetTokenExpires');
    
    if (!user) {
        throw { status: 400, message: 'Invalid or expired reset token' };
    }
    
    user.password = newPassword;
    user.resetToken = undefined;
    user.resetTokenExpires = undefined;
    user.passwordChangedAt = new Date();
    await user.save();
    
    await auditHelper.log(req, {
        action: 'PASSWORD_CHANGE',
        entityType: 'User',
        entityId: user._id,
        entityName: `${user.firstName} ${user.lastName}`,
        company: user.company,
        severity: 'warning'
    });
    
    return { success: true, message: 'Password reset successfully. You can now log in.' };
}

// ============================================================
// Change password — while logged in
// ============================================================
async function changePassword(req, currentPassword, newPassword) {
    if (!currentPassword || !newPassword) {
        throw { status: 400, message: 'Current and new password required' };
    }
    if (newPassword.length < 8) {
        throw { status: 400, message: 'Password must be at least 8 characters' };
    }
    if (currentPassword === newPassword) {
        throw { status: 400, message: 'New password must be different' };
    }
    if (req.user.role === 'employer') {
        const user = await User.findById(req.user._id).select('+password');
        if (!user || !(await user.comparePassword(currentPassword))) throw { status: 401, message: 'Current password is incorrect' };
        const PlatformApproval = require('../models/PlatformApproval');
        const existing = await PlatformApproval.findOne({ company: user.company, requestType: 'employer_password_change', targetId: user._id, status: 'pending' });
        if (existing) return { success: true, pendingApproval: true, message: 'Password change is already awaiting Super Admin approval.' };
        await PlatformApproval.create({ company: user.company, requestedBy: user._id, requestType: 'employer_password_change', targetId: user._id, targetType: 'User', passwordHash: await bcrypt.hash(newPassword, 12) });
        await auditHelper.log(req, { action: 'PASSWORD_CHANGE_REQUESTED', entityType: 'User', entityId: user._id, entityName: `${user.firstName} ${user.lastName}`, company: user.company, severity: 'warning' });
        return { success: true, pendingApproval: true, message: 'Password change submitted for Super Admin approval.' };
    }
    
    const user = await User.findById(req.user._id).select('+password');
    const matches = await user.comparePassword(currentPassword);
    if (!matches) {
        throw { status: 401, message: 'Current password is incorrect' };
    }
    
    user.password = newPassword;
    user.passwordChangedAt = new Date();
    await user.save();
    
    await auditHelper.log(req, {
        action: 'PASSWORD_CHANGE',
        entityType: 'User',
        entityId: user._id,
        entityName: `${user.firstName} ${user.lastName}`,
        company: user.company,
        severity: 'warning'
    });
    
    return { success: true, message: 'Password changed successfully' };
}

// ============================================================
// Send email verification
// ============================================================
async function sendVerificationEmail(req, userId) {
    const emailService = require('../utils/emailService');
    const crypto = require('crypto');
    
    const user = await User.findById(userId);
    if (!user) throw { status: 404, message: 'User not found' };
    if (user.emailVerified) {
        return { success: true, message: 'Email already verified' };
    }
    
    const rawToken = crypto.randomBytes(32).toString('hex');
    const hashedToken = crypto.createHash('sha256').update(rawToken).digest('hex');
    
    user.verificationToken = hashedToken;
    user.verificationTokenExpires = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours
    await user.save();
    
    const verifyUrl = `${process.env.CLIENT_URL || 'http://localhost:3000'}/#verify-email/${rawToken}`;
    
    await emailService.send({
        to: user.email,
        subject: 'StockGuardPro — Verify Your Email',
        html: `
            <h2>Welcome to StockGuardPro</h2>
            <p>Hi ${user.firstName},</p>
            <p>Please verify your email by clicking the link below:</p>
            <p><a href="${verifyUrl}">${verifyUrl}</a></p>
            <p>This link expires in 24 hours.</p>
        `,
        text: `Verify your email: ${verifyUrl}`
    });
    
    return { success: true, message: 'Verification email sent' };
}

// ============================================================
// Verify email
// ============================================================
async function verifyEmail(req, token) {
    const crypto = require('crypto');
    
    const hashedToken = crypto.createHash('sha256').update(token).digest('hex');
    
    const user = await User.findOne({
        verificationToken: hashedToken,
        verificationTokenExpires: { $gt: Date.now() }
    }).select('+verificationToken +verificationTokenExpires');
    
    if (!user) {
        throw { status: 400, message: 'Invalid or expired verification token' };
    }
    
    user.emailVerified = true;
    user.verificationToken = undefined;
    user.verificationTokenExpires = undefined;
    await user.save();
    
    return { success: true, message: 'Email verified successfully' };
}

module.exports = {
    companyLogin,
    userLogin,
    reauthenticate,
    refreshToken,
    registerCompany,
    verifyCaptcha,
    fingerprintVerify,
    generateTokens,
    // New:
    forgotPassword,
    resetPassword,
    changePassword,
    sendVerificationEmail,
    sendVerificationCode,
    resendPendingRegistrationCode,
    verifyEmailCode,
    verifyEmail
};
