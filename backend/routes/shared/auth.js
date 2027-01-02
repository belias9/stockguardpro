/**
 * Auth Routes
 */
const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const authService = require('../../services/authService');
const { authLimiter } = require('../../middleware/ratelimiter');

const setRefreshCookie = (res, token) => res.setHeader('Set-Cookie', `sgp_refresh_token=${encodeURIComponent(token)}; Path=/api/auth; HttpOnly; SameSite=Lax; Max-Age=2592000${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
const clearRefreshCookie = res => res.setHeader('Set-Cookie', `sgp_refresh_token=; Path=/api/auth; HttpOnly; SameSite=Lax; Max-Age=0${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
const sendTokens = (res, result, status = 200) => {
    if (result.refreshToken) setRefreshCookie(res, result.refreshToken);
    const { refreshToken, ...safeResult } = result;
    res.status(status).json({ success: true, ...safeResult });
};

const validate = (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
        return res.status(400).json({ success: false, error: errors.array()[0].msg, fields: errors.array() });
    }
    next();
};

// ============================================================
// POST /api/auth/company/login
// ============================================================
router.post('/company/login', authLimiter, [
    body('name').trim().notEmpty().withMessage('Company name required'),
    body('password').notEmpty().withMessage('Password required')
], validate, async (req, res, next) => {
    try {
        const result = await authService.companyLogin(req, req.body);
        sendTokens(res, result);
    } catch (err) {
        if (err.status) return res.status(err.status).json({ success: false, error: err.message });
        next(err);
    }
});

// ============================================================
// POST /api/auth/user/login
// ============================================================
router.post('/user/login', authLimiter, [
    body('email').isEmail().normalizeEmail().withMessage('Valid email required'),
    body('password').notEmpty().withMessage('Password required'),
    body('companyId').notEmpty().withMessage('Company ID required')
], validate, async (req, res, next) => {
    try {
        const result = await authService.userLogin(req, req.body);
        res.json({ success: true, ...result });
    } catch (err) {
        if (err.status) return res.status(err.status).json({ success: false, error: err.message });
        next(err);
    }
});

// ============================================================
// POST /api/auth/refresh
// ============================================================
router.post('/refresh', [
        body('refreshToken').optional().isString().withMessage('Refresh token must be a string')
], validate, async (req, res, next) => {
    try {
        const cookie = String(req.headers.cookie || '').split(';').map(part => part.trim()).find(part => part.startsWith('sgp_refresh_token='));
        const cookieToken = cookie ? decodeURIComponent(cookie.slice('sgp_refresh_token='.length)) : null;
        const tokens = await authService.refreshToken(req, cookieToken || req.body.refreshToken);
        sendTokens(res, tokens);
    } catch (err) {
        if (err.status) return res.status(err.status).json({ success: false, error: err.message });
        next(err);
    }
});

// ============================================================
// POST /api/auth/register-company
// ============================================================
router.get('/captcha-config', (req, res) => res.json({ success: true, enabled: process.env.REQUIRE_CAPTCHA === 'true', provider: process.env.CAPTCHA_PROVIDER || 'recaptcha', siteKey: process.env.REQUIRE_CAPTCHA === 'true' ? (process.env.CAPTCHA_SITE_KEY || '') : '' }));

router.post('/register-company', [
    body('name').trim().isLength({ min: 2, max: 100 }).withMessage('Company name 2-100 characters'),
    body('email').isEmail().normalizeEmail().withMessage('Valid email required'),
    body('phone').notEmpty().withMessage('Phone required'),
    body('password').isLength({ min: 8 }).withMessage('Password must be at least 8 characters')
], validate, async (req, res, next) => {
    try {
        await authService.verifyCaptcha(req, req.body.captchaToken);
        const result = await authService.registerCompany(req, req.body);
        sendTokens(res, result, 201);
    } catch (err) {
        if (err.status) return res.status(err.status).json({ success: false, error: err.message });
        next(err);
    }
});

// ============================================================
// POST /api/auth/fingerprint/verify (public — device-only)
// ============================================================
router.post('/fingerprint/verify', [
    body('fingerprintTemplate').notEmpty(),
    body('deviceId').notEmpty(),
    body('companyId').notEmpty(),
    body('employeeId').notEmpty()
], validate, async (req, res, next) => {
    try {
        const result = await authService.fingerprintVerify(req, req.body);
        res.json({ success: true, ...result });
    } catch (err) {
        if (err.status) return res.status(err.status).json({ success: false, error: err.message });
        next(err);
    }
});

// ============================================================
// POST /api/auth/forgot-password
// ============================================================
router.post('/forgot-password', [
    body('email').isEmail().normalizeEmail()
], validate, async (req, res, next) => {
    try {
        const result = await authService.forgotPassword(req, req.body.email);
        res.json(result);
    } catch (err) {
        if (err.status) return res.status(err.status).json({ success: false, error: err.message });
        next(err);
    }
});

// ============================================================
// POST /api/auth/reset-password/:token
// ============================================================
router.post('/reset-password/:token', [
    body('newPassword').isLength({ min: 8 })
], validate, async (req, res, next) => {
    try {
        const result = await authService.resetPassword(req, req.params.token, req.body.newPassword);
        res.json(result);
    } catch (err) {
        if (err.status) return res.status(err.status).json({ success: false, error: err.message });
        next(err);
    }
});

// ============================================================
// PUT /api/auth/change-password — requires auth
// ============================================================
const { protect } = require('../../middleware/auth');
const PlatformSetting = require('../../models/PlatformSetting');

router.post('/logout', (req, res) => { clearRefreshCookie(res); res.json({ success: true }); });

router.put('/change-password', protect, [
    body('currentPassword').notEmpty(),
    body('newPassword').isLength({ min: 8 })
], validate, async (req, res, next) => {
    try {
        const result = await authService.changePassword(req, req.body.currentPassword, req.body.newPassword);
        res.json(result);
    } catch (err) {
        if (err.status) return res.status(err.status).json({ success: false, error: err.message });
        next(err);
    }
});

router.post('/reauth', protect, [body('password').notEmpty().withMessage('Password required')], validate, async (req, res, next) => {
    try { res.json({ success: true, ...(await authService.reauthenticate(req, req.body.password)) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.get('/profile', protect, async (req, res, next) => {
    try {
        const User = require('../../models/User');
        const Branch = require('../../models/Branch');
        const Warehouse = require('../../models/Warehouse');
        const user = await User.findById(req.user._id);
        const [managedBranches, managedWarehouses, assignedWarehouses] = await Promise.all([
            Branch.find({ company: user.company, isActive: true, $or: [{ manager: user._id }, { _id: { $in: user.managedBranches || [] } }] }).select('name code').lean(),
            Warehouse.find({ company: user.company, manager: user._id, isActive: true }).select('name code').lean(),
            Warehouse.find({ company: user.company, _id: { $in: user.assignedWarehouses || [] }, isActive: true }).select('name code branch').lean()
        ]);
        const branch = user.branch ? await Branch.findById(user.branch).select('name code').lean() : null;
        res.json({ success: true, user: { ...user.toPublicJSON(), branch: user.branch, branchDetails: branch, managedBranches, managedWarehouses, assignedWarehouses } });
    } catch (err) { next(err); }
});

router.put('/profile', protect, [
    body('firstName').trim().isLength({ min: 1, max: 50 }),
    body('lastName').trim().isLength({ min: 1, max: 50 }),
    body('email').isEmail().normalizeEmail(),
    body('phone').trim().notEmpty().isLength({ max: 40 }),
    body('preferredLanguage').optional().trim().matches(/^[a-z]{2,10}(-[a-z]{2,10})?$/i).withMessage('Invalid language code')
], validate, async (req, res, next) => {
    try {
        const User = require('../../models/User');
        const duplicate = await User.findOne({ company: req.user.company, email: req.body.email, _id: { $ne: req.user._id } }).select('_id');
        if (duplicate) return res.status(409).json({ success: false, error: 'Email is already used by another employee' });
        const user = await User.findById(req.user._id);
        user.firstName = req.body.firstName.trim(); user.lastName = req.body.lastName.trim(); user.email = req.body.email; user.phone = req.body.phone.trim();
        if (process.env.APP_MODE === 'local') user.syncOrigin = 'local';
        if (req.body.preferredLanguage !== undefined) {
            const settings = await PlatformSetting.findOne({ key: 'global' }).select('supportedLanguages').lean();
            const language = req.body.preferredLanguage.toLowerCase();
            if (!(settings?.supportedLanguages || ['en', 'fr']).includes(language)) return res.status(400).json({ success: false, error: 'That language is not enabled by the platform' });
            user.preferredLanguage = language;
        }
        await user.save();
        if (process.env.APP_MODE === 'local') {
            // Push profile changes immediately; the background worker remains
            // the retry path when the cloud is temporarily unavailable.
            require('../../services/syncService').pushLocalUsers().catch(() => {});
        }
        res.json({ success: true, user: user.toPublicJSON() });
    } catch (err) { next(err); }
});

// ============================================================
// POST /api/auth/send-verification — requires auth
// ============================================================
router.post('/send-verification', protect, async (req, res, next) => {
    try {
        const result = await authService.sendVerificationEmail(req, req.user._id);
        res.json(result);
    } catch (err) {
        if (err.status) return res.status(err.status).json({ success: false, error: err.message });
        next(err);
    }
});

// ============================================================
// GET /api/auth/verify-email/:token
// ============================================================
router.get('/verify-email/:token', async (req, res, next) => {
    try {
        const result = await authService.verifyEmail(req, req.params.token);
        res.json(result);
    } catch (err) {
        if (err.status) return res.status(err.status).json({ success: false, error: err.message });
        next(err);
    }
});

router.post('/verify-email-code', [
    body('email').isEmail().normalizeEmail(),
    body('code').isLength({ min: 6, max: 6 }).isNumeric()
], validate, async (req, res, next) => {
    try { const result = await authService.verifyEmailCode(req, req.body.email, req.body.code); res.json(result); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.post('/resend-email-code', authLimiter, [body('email').isEmail().normalizeEmail()], validate, async (req, res, next) => {
    try {
        const pending = await require('../../models/PendingRegistration').findOne({ email: req.body.email }).select('_id');
        if (pending) return res.json(await authService.resendPendingRegistrationCode(req, req.body.email));
        const user = await require('../../models/User').findOne({ email: req.body.email }).select('_id emailVerified');
        if (user && !user.emailVerified) await authService.sendVerificationCode(req, user._id);
        res.json({ success: true, message: 'If the email is registered and unverified, a new code has been sent.' });
    } catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});


module.exports = router;
