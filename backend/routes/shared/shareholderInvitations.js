const express = require('express');
const crypto = require('crypto');
const { body, validationResult } = require('express-validator');
const webauthn = require('@simplewebauthn/server');
const { protect, authorize } = require('../../middleware/auth');
const { writeLimiter } = require('../../middleware/ratelimiter');
const ShareholderInvitation = require('../../models/ShareholderInvitation');
const Company = require('../../models/company');
const emailService = require('../../utils/emailService');
const auditHelper = require('../../utils/auditHelper');

const router = express.Router();
const tokenHash = token => crypto.createHash('sha256').update(String(token || '')).digest('hex');
const personalInfoHash = info => crypto.createHash('sha256').update(JSON.stringify(info)).digest('hex');
const escapeHtml = value => String(value || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const check = (req, res, next) => { const result = validationResult(req); return result.isEmpty() ? next() : res.status(400).json({ success: false, error: result.array()[0].msg }); };
function webauthnConfig(req) {
    const origin = process.env.WEBAUTHN_ORIGIN || process.env.CLIENT_URL;
    if (!origin) throw Object.assign(new Error('Configure WEBAUTHN_ORIGIN and CLIENT_URL before sending shareholder invitations'), { status: 503 });
    const parsed = new URL(origin);
    if (process.env.NODE_ENV === 'production' && parsed.protocol !== 'https:') throw Object.assign(new Error('Shareholder passkey signing requires HTTPS in production'), { status: 503 });
    return { origin: parsed.origin, rpID: process.env.WEBAUTHN_RP_ID || parsed.hostname };
}
function normalizePersonalInfo(input = {}) {
    return {
        name: String(input.name || '').trim().slice(0, 120),
        phone: String(input.phone || '').trim().slice(0, 40),
        address: String(input.address || '').trim().slice(0, 500),
        identificationReference: String(input.identificationReference || '').trim().slice(0, 120)
    };
}
async function sendInvitation(invitation, rawToken, company, req) {
    const base = String(process.env.CLIENT_URL || '').replace(/\/$/, '');
    if (!base) throw Object.assign(new Error('Configure CLIENT_URL before sending shareholder invitations'), { status: 503 });
    const link = `${base}/shareholder-sign.html?token=${encodeURIComponent(rawToken)}`;
    const platformName = escapeHtml(process.env.PLATFORM_NAME || 'StockGuardPro');
    const result = await emailService.send({
        to: invitation.email,
        subject: `Shareholder information request for ${company.name}`,
        text: `You are invited to provide shareholder information for ${company.name}. Ownership: ${invitation.proposed.ownershipPercent}%. This link expires ${invitation.expiresAt.toISOString()}: ${link}`,
        html: `<p>You have been invited to provide shareholder information for <strong>${escapeHtml(company.name)}</strong>.</p><p>Proposed ownership: ${Number(invitation.proposed.ownershipPercent).toFixed(2)}%.</p><p>Use the link below before ${escapeHtml(invitation.expiresAt.toISOString())}. You will be asked to enter your details and sign using your device’s passkey verification (fingerprint, face unlock, or device screen lock where supported).</p><p><a href="${escapeHtml(link)}">Review and sign shareholder details</a></p><p>This link is private. Do not forward it.</p><small>${platformName}</small>`
    });
    return result;
}

// Employer management endpoints.
router.get('/', protect, authorize('employer'), async (req, res, next) => {
    try {
        const invitations = await ShareholderInvitation.find({ company: req.user.company }).select('-tokenHash -challenge -challengeExpiresAt').sort({ createdAt: -1 }).limit(200).lean();
        res.json({ success: true, invitations });
    } catch (err) { next(err); }
});

router.post('/', protect, authorize('employer'), writeLimiter, [
    body('email').isEmail().normalizeEmail().withMessage('Enter a valid shareholder email'),
    body('shares').optional().isFloat({ min: 0 }),
    body('ownershipPercent').isFloat({ min: 0, max: 100 }),
    body('votingPercent').optional().isFloat({ min: 0, max: 100 })
], check, async (req, res, next) => {
    try {
        const company = await Company.findById(req.user.company);
        if (!company) return res.status(404).json({ success: false, error: 'Company not found' });
        if (String(company.primaryEmployer) !== String(req.user._id)) return res.status(403).json({ success: false, error: 'Only the primary employer can invite shareholders' });
        const email = String(req.body.email).trim().toLowerCase();
        if ((company.governance?.shareholders || []).some(owner => owner.email === email)) return res.status(409).json({ success: false, error: 'This email is already registered as a shareholder' });
        const ownershipPercent = Number(req.body.ownershipPercent);
        const pending = await ShareholderInvitation.find({ company: company._id, status: 'pending', expiresAt: { $gt: new Date() } }).select('proposed.ownershipPercent').lean();
        const current = (company.governance?.shareholders || []).reduce((sum, owner) => sum + Number(owner.ownershipPercent || 0), 0);
        const reserved = pending.reduce((sum, invite) => sum + Number(invite.proposed?.ownershipPercent || 0), 0);
        if (current + reserved + ownershipPercent > 100.01) return res.status(400).json({ success: false, error: 'Existing shareholders and pending invitations would exceed 100% ownership' });
        const rawToken = crypto.randomBytes(32).toString('base64url');
        const invitation = await ShareholderInvitation.create({ company: company._id, invitedBy: req.user._id, email, tokenHash: tokenHash(rawToken), expiresAt: new Date(Date.now() + 7 * 86400000), proposed: { shares: Number(req.body.shares || 0), ownershipPercent, votingPercent: Number(req.body.votingPercent ?? ownershipPercent) } });
        let delivery;
        try { delivery = await sendInvitation(invitation, rawToken, company, req); }
        catch (error) { invitation.status = 'revoked'; await invitation.save(); throw error; }
        if (!delivery.success) { invitation.status = 'revoked'; await invitation.save(); return res.status(502).json({ success: false, error: 'Invitation email could not be delivered', detail: delivery.error }); }
        await auditHelper.log(req, { action: 'SHAREHOLDER_INVITATION_CREATE', entityType: 'ShareholderInvitation', entityId: invitation._id, entityName: email });
        res.status(201).json({ success: true, invitation: { _id: invitation._id, email, status: invitation.status, expiresAt: invitation.expiresAt }, emailQueued: !delivery.dev, developmentMode: !!delivery.dev, message: delivery.dev ? 'Email service is in development mode; the invitation link was logged by the backend and was not emailed.' : 'Invitation email sent.' });
    } catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.post('/:id/resend', protect, authorize('employer'), writeLimiter, async (req, res, next) => {
    try {
        const invitation = await ShareholderInvitation.findOne({ _id: req.params.id, company: req.user.company, status: 'pending' });
        if (!invitation) return res.status(404).json({ success: false, error: 'Pending invitation not found' });
        const company = await Company.findById(req.user.company);
        if (String(company?.primaryEmployer) !== String(req.user._id)) return res.status(403).json({ success: false, error: 'Only the primary employer can resend shareholder invitations' });
        const rawToken = crypto.randomBytes(32).toString('base64url');
        invitation.tokenHash = tokenHash(rawToken); invitation.expiresAt = new Date(Date.now() + 7 * 86400000); invitation.challenge = null; invitation.challengeExpiresAt = null; invitation.personalInfoHash = null; await invitation.save();
        const delivery = await sendInvitation(invitation, rawToken, company, req);
        if (!delivery.success) return res.status(502).json({ success: false, error: 'Invitation email could not be delivered', detail: delivery.error });
        res.json({ success: true, developmentMode: !!delivery.dev, message: delivery.dev ? 'Email service is in development mode; the invitation link was logged by the backend and was not emailed.' : 'Invitation email sent again.' });
    } catch (err) { next(err); }
});

router.delete('/:id', protect, authorize('employer'), async (req, res, next) => {
    try {
        const company = await Company.findById(req.user.company).select('primaryEmployer');
        if (String(company?.primaryEmployer) !== String(req.user._id)) return res.status(403).json({ success: false, error: 'Only the primary employer can revoke shareholder invitations' });
        const invitation = await ShareholderInvitation.findOneAndUpdate({ _id: req.params.id, company: req.user.company, status: 'pending' }, { $set: { status: 'revoked', challenge: null, challengeExpiresAt: null } }, { new: true });
        if (!invitation) return res.status(404).json({ success: false, error: 'Pending invitation not found' });
        await auditHelper.log(req, { action: 'SHAREHOLDER_INVITATION_REVOKE', entityType: 'ShareholderInvitation', entityId: invitation._id, entityName: invitation.email });
        res.json({ success: true });
    } catch (err) { next(err); }
});

// Public one-time invitation endpoints. The random token is stored only as a hash.
router.post('/public/details', writeLimiter, [body('token').isLength({ min: 32, max: 200 })], check, async (req, res, next) => {
    try {
        const invitation = await ShareholderInvitation.findOne({ tokenHash: tokenHash(req.body.token), status: 'pending', expiresAt: { $gt: new Date() } }).select('+tokenHash');
        if (!invitation) return res.status(410).json({ success: false, error: 'This shareholder invitation is invalid, expired, or already used' });
        const company = await Company.findById(invitation.company).select('name');
        res.json({ success: true, invitation: { email: invitation.email, expiresAt: invitation.expiresAt, proposed: invitation.proposed }, companyName: company?.name || 'Company' });
    } catch (err) { next(err); }
});

router.post('/public/options', writeLimiter, [body('token').isLength({ min: 32, max: 200 }), body('personalInfo.name').trim().notEmpty().isLength({ max: 120 }), body('personalInfo.phone').trim().notEmpty().isLength({ max: 40 }), body('personalInfo.address').trim().notEmpty().isLength({ max: 500 }), body('personalInfo.identificationReference').optional().isLength({ max: 120 })], check, async (req, res, next) => {
    try {
        const invitation = await ShareholderInvitation.findOne({ tokenHash: tokenHash(req.body.token), status: 'pending', expiresAt: { $gt: new Date() } }).select('+tokenHash +challenge +challengeExpiresAt');
        if (!invitation) return res.status(410).json({ success: false, error: 'This shareholder invitation is invalid, expired, or already used' });
        const company = await Company.findById(invitation.company).select('name');
        const { rpID } = webauthnConfig(req);
        const info = normalizePersonalInfo(req.body.personalInfo);
        const boundChallenge = crypto.createHash('sha256').update(Buffer.concat([crypto.randomBytes(32), Buffer.from(JSON.stringify({ invitation: String(invitation._id), info, proposed: invitation.proposed }))])).digest();
        const options = await webauthn.generateRegistrationOptions({ rpName: company?.name || 'Shareholder Registration', rpID, userID: Buffer.from(String(invitation._id)), userName: invitation.email, userDisplayName: info.name, attestationType: 'none', challenge: boundChallenge, authenticatorSelection: { residentKey: 'discouraged', userVerification: 'required' } });
        invitation.challenge = options.challenge; invitation.personalInfoHash = personalInfoHash(info); invitation.challengeExpiresAt = new Date(Date.now() + 5 * 60 * 1000); await invitation.save();
        res.json({ success: true, options, origin: process.env.WEBAUTHN_ORIGIN || process.env.CLIENT_URL, companyName: company?.name || 'Company' });
    } catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.post('/public/complete', writeLimiter, [body('token').isLength({ min: 32, max: 200 }), body('personalInfo.name').trim().notEmpty().isLength({ max: 120 }), body('personalInfo.phone').trim().notEmpty().isLength({ max: 40 }), body('personalInfo.address').trim().notEmpty().isLength({ max: 500 }), body('credential').isObject()], check, async (req, res, next) => {
    try {
        const invitation = await ShareholderInvitation.findOne({ tokenHash: tokenHash(req.body.token), status: 'pending', expiresAt: { $gt: new Date() } }).select('+tokenHash +challenge +challengeExpiresAt +personalInfoHash');
        if (!invitation || !invitation.challenge || !invitation.challengeExpiresAt || invitation.challengeExpiresAt < new Date()) return res.status(410).json({ success: false, error: 'Invitation or signing challenge expired; restart from the email link' });
        const info = normalizePersonalInfo(req.body.personalInfo);
        if (!invitation.personalInfoHash || personalInfoHash(info) !== invitation.personalInfoHash) return res.status(400).json({ success: false, error: 'The personal details changed after signing began; start the passkey signature again' });
        const { origin, rpID } = webauthnConfig(req);
        const verification = await webauthn.verifyRegistrationResponse({ response: req.body.credential, expectedChallenge: invitation.challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true });
        if (!verification.verified || !verification.registrationInfo?.userVerified) return res.status(401).json({ success: false, error: 'Device user verification was not completed' });
        const company = await Company.findById(invitation.company);
        if (!company) return res.status(404).json({ success: false, error: 'Company no longer exists' });
        const owners = company.governance?.shareholders || [];
        if (owners.some(owner => owner.email === invitation.email)) return res.status(409).json({ success: false, error: 'A shareholder with this email already exists; ask the employer to review ownership records' });
        const ownershipTotal = owners.reduce((sum, owner) => sum + Number(owner.ownershipPercent || 0), 0);
        if (ownershipTotal + Number(invitation.proposed.ownershipPercent || 0) > 100.01) return res.status(409).json({ success: false, error: 'Ownership was changed while this invitation was pending; contact the employer before signing again' });
        const credential = verification.registrationInfo.credential;
        const shareholder = { ...info, email: invitation.email, shares: invitation.proposed.shares, ownershipPercent: invitation.proposed.ownershipPercent, votingPercent: invitation.proposed.votingPercent, signedAt: new Date(), signatureCredentialId: credential.id, signatureDeviceType: verification.registrationInfo.credentialDeviceType || 'unknown', signatureUserVerified: true };
        company.governance.shareholders.push(shareholder); company.governance.updatedAt = new Date(); await company.save();
        invitation.status = 'completed'; invitation.completedAt = new Date(); invitation.shareholderId = company.governance.shareholders[company.governance.shareholders.length - 1]._id; invitation.challenge = null; invitation.challengeExpiresAt = null; invitation.personalInfoHash = null; await invitation.save();
        res.json({ success: true, message: 'Shareholder information and passkey signature were recorded.' });
    } catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

module.exports = router;
