const express = require('express');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const mongoose = require('mongoose');
const router = express.Router();
const PlatformAdmin = require('../models/PlatformAdmin');
const Company = require('../models/company');
const User = require('../models/User');
const Branch = require('../models/Branch');
const Warehouse = require('../models/Warehouse');
const Subscription = require('../models/Subscription');
const SubscriptionPlan = require('../models/SubscriptionPlan');
const PlatformSetting = require('../models/PlatformSetting');
const PlatformPayment = require('../models/PlatformPayment');
const PlatformAuditLog = require('../models/PlatformAuditLog');
const PlatformSubscriptionHistory = require('../models/PlatformSubscriptionHistory');
const PlatformSession = require('../models/PlatformSession');
const PlatformWorkspaceRecord = require('../models/PlatformWorkspaceRecord');
const ArchiveRecord = require('../models/ArchiveRecord');
const ArchiveProgress = require('../models/ArchiveProgress');
const os = require('os');
const fs = require('fs');
const path = require('path');
const platformService = require('../services/platformService');
const { syncPlanFeaturesToCompanies } = require('../services/subscriptionFeatureService');
const { protectPlatform, platformPermission, platformRole, PLATFORM_ROLE_PERMISSIONS } = require('../middleware/platformAuth');
const localServerActivationService = require('../services/localServerActivationService');
const LocalServerActivation = require('../models/LocalServerActivation');
const { authLimiter } = require('../middleware/ratelimiter');
const { AI_SERVICE_CATALOG, AI_SERVICE_KEYS } = require('../services/ai/planServiceCatalog');
const { clearPlatformNameCache } = require('../services/platformBrandingService');
const { getPaymentProviderStatus, hasConfiguredProvider } = require('../services/paymentProviderStatus');
const SoftwareRelease = require('../models/SoftwareRelease');
const ReleaseAssignment = require('../models/ReleaseAssignment');
const softwareReleaseService = require('../services/softwareReleaseService');
const TutorialVideo = require('../models/TutorialVideo');
const PlatformApproval = require('../models/PlatformApproval');
const { archiveLocation } = require('../services/locationLifecycleService');

const PLATFORM_ROLES = ['super_admin', 'operations_admin', 'billing_manager', 'support_agent', 'technical_admin', 'auditor'];
const pageArgs = query => ({ page: Math.max(1, Number.parseInt(query.page, 10) || 1), limit: Math.min(100, Math.max(1, Number.parseInt(query.limit, 10) || 25)) });
const escapeRegExp = value => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const publicAdmin = admin => ({ id: admin._id, name: admin.name, email: admin.email, role: admin.role, isActive: admin.isActive, requirePasswordChange: !!admin.requirePasswordChange, createdAt: admin.createdAt, lastLoginAt: admin.lastLoginAt, lastLoginIp: admin.lastLoginIp });
const badId = id => !mongoose.isValidObjectId(id);
function validatePlanAIServices(value, features) {
    const hasGeneralManager = Array.isArray(features) && features.includes('ai_general_manager');
    if (!hasGeneralManager) return { value: [] };
    if (!Array.isArray(value)) return { error: 'Select at least one Master AI General Manager service for this plan' };
    const services = [...new Set(value.map(item => String(item)))];
    if (!services.length || services.some(item => !AI_SERVICE_KEYS.includes(item))) return { error: 'Choose one or more valid Master AI General Manager services' };
    return { value: services };
}
const validPlanPrices = prices => !prices || ['XAF','XOF','USD'].every(currency => !prices[currency] || ['monthly','annual'].every(cycle => prices[currency][cycle] == null || (Number.isFinite(Number(prices[currency][cycle])) && Number(prices[currency][cycle]) >= 0)));
const validPlanLimits = limits => !limits || typeof limits === 'object' && !Array.isArray(limits) && Object.entries(limits).every(([key, value]) => Number.isFinite(Number(value)) && Number(value) >= 0 && (key !== 'inventoryImportRows' || Number(value) <= 3000));
const audit = (req, fields) => platformService.writeAudit(req, fields);
const platformCookieSameSite = String(process.env.PLATFORM_COOKIE_SAMESITE || (process.env.NODE_ENV === 'production' ? 'None' : 'Strict'));
const setSessionCookie = (res, token) => res.setHeader('Set-Cookie', `sgp_platform_session=${encodeURIComponent(token)}; Path=/api/platform; HttpOnly; SameSite=${platformCookieSameSite}; Max-Age=28800${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
const clearSessionCookie = res => res.setHeader('Set-Cookie', `sgp_platform_session=; Path=/api/platform; HttpOnly; SameSite=${platformCookieSameSite}; Max-Age=0${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
const issueSession = async (admin, req) => {
    const jti = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + 8 * 60 * 60 * 1000);
    await PlatformSession.create({ admin: admin._id, jtiHash: crypto.createHash('sha256').update(jti).digest('hex'), ipAddress: req.ip, userAgent: String(req.get('user-agent') || '').slice(0, 400), expiresAt });
    return jwt.sign({ id: admin._id, sessionVersion: admin.sessionVersion || 0, jti }, process.env.PLATFORM_JWT_SECRET, { expiresIn: '8h' });
};
const temporaryPassword = () => {
    const alphabet = 'abcdefghijklmnopqrstuvwxyz'; const upper = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'; const digits = '0123456789'; const symbols = '-_';
    const chars = [upper[crypto.randomInt(upper.length)], alphabet[crypto.randomInt(alphabet.length)], digits[crypto.randomInt(digits.length)], ...Array.from({ length: 21 }, () => (upper + alphabet + digits + symbols)[crypto.randomInt(upper.length + alphabet.length + digits.length + symbols.length)])];
    for (let i = chars.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
    return chars.join('');
};

router.post('/auth/login', authLimiter, async (req, res, next) => {
    try {
        if (!process.env.PLATFORM_JWT_SECRET) return res.status(503).json({ success: false, error: 'Platform authentication is not configured' });
        const email = String(req.body.email || '').trim().toLowerCase();
        const admin = await PlatformAdmin.findOne({ email }).select('+password');
        if (!admin || !(await admin.comparePassword(req.body.password || '')) || !admin.isActive) {
            await PlatformAuditLog.create({ actorRole: 'system', action: 'PLATFORM_LOGIN_FAILED', targetType: 'platform_account', targetId: null, outcome: 'failure', metadata: { email: email.slice(0, 160) }, ipAddress: req.ip });
            return res.status(401).json({ success: false, error: 'Invalid platform credentials' });
        }
        // Seamlessly migrate accounts created before the platform role rename.
        if (admin.role === 'analytics_super_admin') admin.role = 'super_admin';
        admin.lastLoginAt = new Date(); admin.lastLoginIp = req.ip; await admin.save();
        await PlatformAuditLog.create({ actor: admin._id, actorRole: admin.role, action: 'PLATFORM_LOGIN', targetType: 'platform_account', targetId: String(admin._id), ipAddress: req.ip });
        const token = await issueSession(admin, req); setSessionCookie(res, token);
        res.json({ success: true, admin: publicAdmin(admin) });
    } catch (e) { next(e); }
});

router.get('/public-settings', async (req, res, next) => {
    try {
        const saved = await PlatformSetting.findOne({ key: 'global' }).select('platformName contactEmail supportUrl').lean();
        res.set('Cache-Control', 'no-store, max-age=0');
        res.json({ success: true, settings: { platformName: saved?.platformName || process.env.PLATFORM_NAME || 'StockGuardPro', contactEmail: saved?.contactEmail || process.env.PLATFORM_CONTACT_EMAIL || '', supportUrl: saved?.supportUrl || process.env.PLATFORM_SUPPORT_URL || '' } });
    } catch (error) { next(error); }
});

router.get('/tutorial-videos', async (req, res, next) => {
    try { const videos = await TutorialVideo.find({}).select('role title taskKey page slideIndex videoUrl videoData videoMimeType updatedAt').lean(); res.json({ success: true, videos }); }
    catch (err) { next(err); }
});

router.use(protectPlatform);

// Software release control. Release publication and company assignment are
// intentionally restricted to the platform Super Admin.
router.get('/software-releases', platformRole('super_admin'), async (req, res, next) => {
    try {
        const releases = await SoftwareRelease.find().populate('createdBy', 'name email').populate('approvedBy', 'name email').sort({ createdAt: -1 }).limit(200).lean();
        const counts = await ReleaseAssignment.aggregate([{ $group: { _id: { release: '$release', status: '$status' }, count: { $sum: 1 } } }]);
        const byRelease = new Map(); counts.forEach(row => { const key = String(row._id.release); const value = byRelease.get(key) || {}; value[row._id.status] = row.count; byRelease.set(key, value); });
        res.json({ success: true, releases: releases.map(release => ({ ...release, assignmentCounts: byRelease.get(String(release._id)) || {} })) });
    } catch (error) { next(error); }
});

router.post('/software-releases', platformRole('super_admin'), async (req, res, next) => {
    try {
        const required = ['releaseId', 'version', 'packageName', 'packageUrl', 'manifestUrl', 'signatureUrl', 'packageSha256'];
        if (required.some(key => !String(req.body[key] || '').trim())) return res.status(400).json({ success: false, error: 'Release ID, version, artifact URLs, and SHA-256 hashes are required' });
        const release = await softwareReleaseService.createRelease(req.body, req.platformAdmin._id);
        await audit(req, { action: 'SOFTWARE_RELEASE_CREATED', targetType: 'system', targetId: String(release._id), metadata: { releaseId: release.releaseId, version: release.version, channel: release.channel } });
        res.status(201).json({ success: true, release });
    } catch (error) { if (error.code === 11000) return res.status(409).json({ success: false, error: 'Release ID already exists' }); if (error.name === 'ValidationError') return res.status(400).json({ success: false, error: error.message }); next(error); }
});

router.post('/software-releases/:id/approve', platformRole('super_admin'), async (req, res, next) => {
    try { const release = await softwareReleaseService.approveRelease(req.params.id, req.platformAdmin._id); await audit(req, { action: 'SOFTWARE_RELEASE_APPROVED', targetType: 'system', targetId: String(release._id), metadata: { releaseId: release.releaseId, version: release.version } }); res.json({ success: true, release }); }
    catch (error) { if (error.status) return res.status(error.status).json({ success: false, error: error.message }); next(error); }
});

router.post('/software-releases/:id/assign', platformRole('super_admin'), async (req, res, next) => {
    try { const assignments = await softwareReleaseService.assignRelease(req.params.id, req.body.companyIds, req.platformAdmin._id, req.body.scheduledAt); await audit(req, { action: 'SOFTWARE_RELEASE_ASSIGNED', targetType: 'system', targetId: String(req.params.id), metadata: { companyCount: assignments.length, companyIds: assignments.map(item => String(item.company)) } }); res.json({ success: true, assignments }); }
    catch (error) { if (error.status) return res.status(error.status).json({ success: false, error: error.message }); next(error); }
});

router.get('/software-releases/:id/assignments', platformRole('super_admin'), async (req, res, next) => {
    try { const assignments = await ReleaseAssignment.find({ release: req.params.id }).populate('company', 'name email').sort({ createdAt: -1 }).lean(); res.json({ success: true, assignments }); }
    catch (error) { next(error); }
});

router.post('/software-releases/:id/:action', platformRole('super_admin'), async (req, res, next) => {
    try {
        if (!['pause', 'cancel'].includes(req.params.action)) return res.status(400).json({ success: false, error: 'Unsupported release action' });
        const status = req.params.action === 'pause' ? 'paused' : 'cancelled';
        const release = await SoftwareRelease.findOneAndUpdate({ _id: req.params.id, status: { $in: ['draft', 'approved', 'paused'] } }, { $set: { status, ...(status === 'paused' ? { pausedAt: new Date() } : { cancelledAt: new Date() }) } }, { new: true });
        if (!release) return res.status(404).json({ success: false, error: 'Release not found or cannot be changed' });
        await ReleaseAssignment.updateMany({ release: release._id, status: { $in: ['pending', 'scheduled', 'paused'] } }, { $set: { status } });
        await audit(req, { action: `SOFTWARE_RELEASE_${status.toUpperCase()}`, targetType: 'system', targetId: String(release._id), metadata: { releaseId: release.releaseId } });
        res.json({ success: true, release });
    } catch (error) { next(error); }
});

router.get('/tutorial-videos/manage', platformPermission('settings.read', 'settings.manage'), async (req, res, next) => {
    try { res.json({ success: true, videos: await TutorialVideo.find({}).sort({ role: 1 }).lean() }); } catch (err) { next(err); }
});

router.put('/tutorial-videos/:role', platformPermission('settings.manage'), async (req, res, next) => {
    try {
        const roles = ['employer', 'manager', 'cashier', 'sales', 'shop_buyer', 'stock', 'main_stock', 'accounting', 'employee'];
        if (!roles.includes(req.params.role)) return res.status(400).json({ success: false, error: 'Invalid tutorial role' });
        const title = String(req.body.title || 'Workflow tutorial').trim().slice(0, 160);
        const taskKey = String(req.body.taskKey || '').trim().slice(0, 160);
        const page = String(req.body.page || '').trim().slice(0, 80);
        const slideIndex = req.body.slideIndex === '' || req.body.slideIndex === null || req.body.slideIndex === undefined ? null : Number(req.body.slideIndex);
        if (slideIndex !== null && (!Number.isInteger(slideIndex) || slideIndex < 0 || slideIndex > 50)) return res.status(400).json({ success: false, error: 'Tutorial step must be a valid non-negative number' });
        const videoUrl = String(req.body.videoUrl || '').trim();
        const videoData = String(req.body.videoData || '');
        const videoMimeType = String(req.body.videoMimeType || '').trim().toLowerCase();
        if (videoUrl && !/^https:\/\//i.test(videoUrl)) return res.status(400).json({ success: false, error: 'Video URL must use HTTPS' });
        if (videoData && videoData.length > 14500000) return res.status(400).json({ success: false, error: 'Uploaded video is too large. Use a video under 10 MB or provide an HTTPS video URL.' });
        if (videoData && !/^data:video\/(mp4|webm|ogg);base64,[A-Za-z0-9+/=]+$/i.test(videoData)) return res.status(400).json({ success: false, error: 'Video upload must be MP4, WebM or OGG data' });
        if (videoData && !['video/mp4', 'video/webm', 'video/ogg'].includes(videoMimeType)) return res.status(400).json({ success: false, error: 'A supported video MIME type is required' });
        const video = await TutorialVideo.findOneAndUpdate({ role: req.params.role }, { title, taskKey, page, slideIndex, videoUrl, videoData, videoMimeType, updatedBy: req.platformAdmin._id }, { upsert: true, new: true, runValidators: true });
        res.json({ success: true, video });
    } catch (err) { next(err); }
});

router.delete('/tutorial-videos/:role', platformPermission('settings.manage'), async (req, res, next) => {
    try { await TutorialVideo.deleteOne({ role: req.params.role }); res.json({ success: true }); } catch (err) { next(err); }
});
router.get('/approvals', platformRole('super_admin'), async (req, res, next) => {
    try {
        const status = ['pending', 'approved', 'rejected'].includes(String(req.query.status)) ? String(req.query.status) : 'pending';
        const approvals = await PlatformApproval.find({ status }).populate('company', 'name email').populate('requestedBy', 'firstName lastName email').sort({ createdAt: -1 }).limit(200).lean();
        res.json({ success: true, approvals });
    } catch (e) { next(e); }
});
router.post('/approvals/:id/decision', platformRole('super_admin'), async (req, res, next) => {
    try {
        const decision = String(req.body.decision || '');
        if (!['approve', 'reject'].includes(decision)) return res.status(400).json({ success: false, error: 'Decision must be approve or reject' });
        const approval = await PlatformApproval.findOne({ _id: req.params.id, status: 'pending' }).select('+passwordHash');
        if (!approval) return res.status(404).json({ success: false, error: 'Pending approval not found' });
        if (decision === 'approve') {
            if (approval.requestType === 'branch_deactivation') {
                const branch = await Branch.findOne({ _id: approval.targetId, company: approval.company, isDeleted: { $ne: true }, isActive: true });
                if (!branch) return res.status(409).json({ success: false, error: 'Branch is already inactive or unavailable' });
                branch.isActive = false; await branch.save();
            } else if (approval.requestType === 'warehouse_deactivation') {
                const warehouse = await Warehouse.findOne({ _id: approval.targetId, company: approval.company, isDeleted: { $ne: true }, isActive: true });
                if (!warehouse) return res.status(409).json({ success: false, error: 'Warehouse is already inactive or unavailable' });
                warehouse.isActive = false; await warehouse.save();
            } else if (approval.requestType === 'branch_deletion') {
                const branch = await Branch.findOne({ _id: approval.targetId, company: approval.company, isDeleted: { $ne: true } });
                if (!branch) return res.status(409).json({ success: false, error: 'Branch is already deleted or unavailable' });
                branch.isActive = false; branch.isDeleted = true; branch.deletedAt = new Date(); branch.deletionReason = approval.requestReason || approval.decisionReason || ''; await branch.save();
                const branchWarehouses = await Warehouse.find({ company: approval.company, branch: branch._id, isDeleted: { $ne: true } });
                for (const warehouse of branchWarehouses) { warehouse.isActive = false; warehouse.isDeleted = true; warehouse.deletedAt = new Date(); warehouse.deletionReason = branch.deletionReason; await warehouse.save(); await archiveLocation(warehouse, 'Warehouse'); }
                await archiveLocation(branch, 'Branch');
            } else if (approval.requestType === 'warehouse_deletion') {
                const warehouse = await Warehouse.findOne({ _id: approval.targetId, company: approval.company, isDeleted: { $ne: true } });
                if (!warehouse) return res.status(409).json({ success: false, error: 'Warehouse is already deleted or unavailable' });
                warehouse.isActive = false; warehouse.isDeleted = true; warehouse.deletedAt = new Date(); warehouse.deletionReason = approval.requestReason || approval.decisionReason || ''; await warehouse.save(); await archiveLocation(warehouse, 'Warehouse');
            } else if (approval.requestType === 'branch_restore') {
                const branch = await Branch.findOne({ _id: approval.targetId, company: approval.company, isDeleted: true });
                if (!branch) return res.status(409).json({ success: false, error: 'Deleted branch is unavailable for restoration' });
                branch.isDeleted = false; branch.isActive = true; branch.deletedAt = null; branch.deletionReason = ''; await branch.save();
            } else if (approval.requestType === 'warehouse_restore') {
                const warehouse = await Warehouse.findOne({ _id: approval.targetId, company: approval.company, isDeleted: true });
                if (!warehouse) return res.status(409).json({ success: false, error: 'Deleted warehouse is unavailable for restoration' });
                const branch = await Branch.findOne({ _id: warehouse.branch, company: approval.company, isDeleted: { $ne: true }, isActive: true });
                if (!branch) return res.status(409).json({ success: false, error: 'Restore the warehouse branch first' });
                warehouse.isDeleted = false; warehouse.isActive = true; warehouse.deletedAt = null; warehouse.deletionReason = ''; await warehouse.save();
            } else if (approval.requestType === 'employer_password_change') {
                const user = await User.findOne({ _id: approval.targetId, company: approval.company, role: 'employer' }).select('+password');
                if (!user || !approval.passwordHash) return res.status(409).json({ success: false, error: 'Employer password request is invalid' });
                user.password = approval.passwordHash; user.passwordChangedAt = new Date(); await user.save();
            } else if (approval.requestType === 'company_password_change') {
                const company = await Company.findOne({ _id: approval.company }).select('+password');
                if (!company || !approval.passwordHash) return res.status(409).json({ success: false, error: 'Company password request is invalid' });
                company.password = approval.passwordHash; await company.save();
            }
        }
        approval.status = decision === 'approve' ? 'approved' : 'rejected'; approval.decidedBy = req.platformAdmin._id; approval.decidedAt = new Date(); approval.decisionReason = String(req.body.reason || '').trim().slice(0, 1000); await approval.save();
        await audit(req, { action: `PLATFORM_APPROVAL_${approval.status.toUpperCase()}`, targetType: approval.targetType, targetId: String(approval.targetId || approval.company), company: approval.company, reason: approval.decisionReason, metadata: { requestType: approval.requestType } });
        res.json({ success: true, approval });
    } catch (e) { next(e); }
});
router.get('/local-server-activations', platformPermission('company.status'), async (req, res, next) => {
    try {
        const filter = req.query.status ? { status: String(req.query.status) } : {};
        const requests = await LocalServerActivation.find(filter).populate('company', 'name email').populate('requestedBy', 'firstName lastName email').populate('requestedBranches', 'name code').populate('allowedBranches', 'name code').sort({ createdAt: -1 }).limit(200).lean();
        const LocalServerDevice = require('../models/LocalServerDevice');
        const since = new Date(Date.now() - 86400000);
        const enriched = await Promise.all(requests.map(async request => ({ ...request, connectedDevices: await LocalServerDevice.countDocuments({ activation: request._id, blocked: false, lastSeenAt: { $gte: since } }) })));
        res.json({ success: true, requests: enriched });
    } catch (e) { next(e); }
});
router.get('/local-server-activations/:id/devices', platformPermission('company.status'), async (req, res, next) => {
    try {
        const LocalServerDevice = require('../models/LocalServerDevice');
        const devices = await LocalServerDevice.find({ activation: req.params.id }).populate('lastUser', 'firstName lastName email').sort({ lastSeenAt: -1 }).lean();
        res.json({ success: true, devices });
    } catch (e) { next(e); }
});
router.post('/local-server-activations/:id/devices/:deviceId/block', platformPermission('company.status'), async (req, res, next) => {
    try {
        if (req.platformAdmin.role !== 'super_admin') return res.status(403).json({ success: false, error: 'Only the Super Admin can block a local-server device' });
        const LocalServerDevice = require('../models/LocalServerDevice');
        const device = await LocalServerDevice.findOneAndUpdate({ activation: req.params.id, deviceId: req.params.deviceId }, { $set: { blocked: true } }, { new: true });
        if (!device) return res.status(404).json({ success: false, error: 'Local-server device not found' });
        res.json({ success: true, device });
    } catch (e) { next(e); }
});
router.post('/local-server-activations/:id/approve', platformPermission('company.status'), async (req, res, next) => {
    try {
        if (req.platformAdmin.role !== 'super_admin') return res.status(403).json({ success: false, error: 'Only the Super Admin can issue local-server activation tokens' });
        const result = await localServerActivationService.issueActivation({ activationId: req.params.id, platformAdmin: req.platformAdmin._id, serverId: req.body.serverId, branchIds: req.body.branchIds, expiresInDays: req.body.expiresInDays, maxDevices: req.body.maxDevices });
        await audit(req, { action: 'LOCAL_SERVER_ACTIVATION_ISSUED', targetType: 'system', targetId: String(result.activation._id), company: result.activation.company, metadata: { resourceType: 'local_server', serverId: result.activation.serverId, allowedBranches: result.activation.allowedBranches, expiresAt: result.activation.expiresAt } });
        res.json({ success: true, activation: { id: result.activation._id, company: result.activation.company, serverId: result.activation.serverId, allowedBranches: result.activation.allowedBranches, expiresAt: result.activation.expiresAt, maxDevices: result.activation.maxDevices }, token: result.token });
    } catch (e) { if (e.status) return res.status(e.status).json({ success: false, error: e.message }); next(e); }
});
router.post('/local-server-activations/:id/revoke', platformPermission('company.status'), async (req, res, next) => {
    try { if (req.platformAdmin.role !== 'super_admin') return res.status(403).json({ success: false, error: 'Only the Super Admin can revoke local-server activation tokens' }); const activation = await LocalServerActivation.findOneAndUpdate({ _id: req.params.id, status: 'active' }, { $set: { status: 'revoked', revokedAt: new Date(), revokedBy: req.platformAdmin._id, revocationReason: String(req.body.reason || '').trim().slice(0, 500) } }, { new: true }); if (!activation) return res.status(404).json({ success: false, error: 'Active local-server activation not found' }); await audit(req, { action: 'LOCAL_SERVER_ACTIVATION_REVOKED', targetType: 'system', targetId: String(activation._id), company: activation.company, reason: activation.revocationReason, metadata: { resourceType: 'local_server' } }); res.json({ success: true, activation }); } catch (e) { next(e); }
});
router.get('/me', (req, res) => res.json({ success: true, admin: publicAdmin(req.platformAdmin), permissions: PLATFORM_ROLE_PERMISSIONS[req.platformAdmin.role] || [] }));
router.get('/permissions', platformPermission('roles.read', 'accounts.manage'), (req, res) => res.json({ success: true, roles: PLATFORM_ROLES.map(role => ({ role, permissions: PLATFORM_ROLE_PERMISSIONS[role] || [] })) }));
router.post('/auth/change-password', async (req, res, next) => {
    try {
        const currentPassword = String(req.body.currentPassword || '');
        const newPassword = String(req.body.newPassword || '');
        const admin = await PlatformAdmin.findById(req.platformAdmin._id).select('+password');
        if (!admin || !(await admin.comparePassword(currentPassword))) return res.status(401).json({ success: false, error: 'Current password is incorrect' });
        if (newPassword.length < 12 || !/[A-Z]/.test(newPassword) || !/[a-z]/.test(newPassword) || !/[0-9]/.test(newPassword)) return res.status(400).json({ success: false, error: 'New password must be at least 12 characters and include upper case, lower case, and a number' });
        admin.password = newPassword; admin.requirePasswordChange = false; admin.sessionVersion = (admin.sessionVersion || 0) + 1; await admin.save();
        await PlatformSession.updateMany({ admin: admin._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
        await audit(req, { action: 'PLATFORM_PASSWORD_CHANGED', targetType: 'platform_account', targetId: String(admin._id) });
        const token = await issueSession(admin, req); setSessionCookie(res, token);
        res.json({ success: true, admin: publicAdmin(admin) });
    } catch (e) { next(e); }
});
router.post('/auth/logout', async (req, res, next) => {
    try { if (req.platformSession) await PlatformSession.updateOne({ _id: req.platformSession._id, revokedAt: null }, { $set: { revokedAt: new Date() } }); await audit(req, { action: 'PLATFORM_LOGOUT', targetType: 'platform_account', targetId: String(req.platformAdmin._id) }); clearSessionCookie(res); res.json({ success: true }); }
    catch (e) { next(e); }
});

router.get('/overview', platformPermission('analytics.read', 'company.read', 'health.read'), async (req, res, next) => {
    try {
        const since = new Date(); since.setDate(since.getDate() - 30);
        const [totalCompanies, activeCompanies, suspendedCompanies, trialCompanies, activeSubscriptions, expiredSubscriptions, pendingPayments, activePlans, activePlatformUsers, registrations, revenue, recentActivity, openSupportTickets] = await Promise.all([
            Company.countDocuments(), Company.countDocuments({ isActive: true }), Company.countDocuments({ isActive: false }),
            Subscription.countDocuments({ status: 'trial' }), Subscription.countDocuments({ status: 'active' }), Subscription.countDocuments({ status: 'expired' }),
            PlatformPayment.countDocuments({ status: 'pending' }), SubscriptionPlan.countDocuments({ active: true }), PlatformAdmin.countDocuments({ isActive: true }),
            Company.countDocuments({ createdAt: { $gte: since } }),
            PlatformPayment.aggregate([{ $match: { status: 'verified' } }, { $group: { _id: '$currency', gross: { $sum: '$amount' }, count: { $sum: 1 } } }]),
            PlatformAuditLog.find().sort({ createdAt: -1 }).limit(8).select('action actorRole targetType targetId company outcome createdAt').lean()
            ,PlatformWorkspaceRecord.countDocuments({ kind: 'support_ticket', status: { $in: ['open', 'in_progress', 'waiting_company'] } })
        ]);
        const health = mongoose.connection.readyState === 1 ? 'healthy' : 'critical';
        const canViewPlatformRevenue = (PLATFORM_ROLE_PERMISSIONS[req.platformAdmin.role] || []).some(permission => ['*', 'payment.read', 'analytics.read'].includes(permission));
        res.json({ success: true, metrics: { totalCompanies, activeCompanies, suspendedCompanies, trialCompanies, activeSubscriptions, expiredSubscriptions, pendingPayments, activePlans, activePlatformUsers, newCompanies30d: registrations, systemHealth: health, grossPlatformCollections: canViewPlatformRevenue ? revenue : null, openSupportTickets }, recentActivity });
    } catch (e) { next(e); }
});

router.get('/companies', platformPermission('company.read'), async (req, res, next) => {
    try {
        const { page, limit } = pageArgs(req.query); const filter = {};
        if (req.query.status === 'active') filter.isActive = true;
        if (req.query.status === 'suspended') filter.isActive = false;
        if (req.query.country) filter['address.country'] = new RegExp(`^${escapeRegExp(String(req.query.country).slice(0, 80))}$`, 'i');
        if (req.query.q) { const text = String(req.query.q).slice(0, 100); const regex = new RegExp(escapeRegExp(text), 'i'); filter.$or = [{ name: regex }, { email: regex }, { phone: regex }, ...(mongoose.isValidObjectId(text) ? [{ _id: text }] : [])]; }
        if (req.query.plan) {
            const plan = await SubscriptionPlan.findOne({ key: String(req.query.plan).slice(0, 80) }).select('_id').lean();
            const subscriptionsForPlan = plan ? await Subscription.find({ plan: plan._id }).select('company').lean() : [];
            filter._id = { $in: subscriptionsForPlan.map(subscription => subscription.company) };
        }
        if (req.query.subscriptionStatus) {
            const subscriptionsForStatus = await Subscription.find({ status: String(req.query.subscriptionStatus).slice(0, 40) }).select('company').lean();
            const statusCompanyIds = subscriptionsForStatus.map(subscription => subscription.company);
            filter._id = filter._id?.$in ? { $in: filter._id.$in.filter(id => statusCompanyIds.some(statusId => String(statusId) === String(id))) } : { $in: statusCompanyIds };
        }
        const [companies, total] = await Promise.all([
            Company.find(filter).select('name email phone address.country isActive isOnboarding primaryEmployer createdAt').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
            Company.countDocuments(filter)
        ]);
        const ids = companies.map(c => c._id);
        const [subscriptions, employeeCounts, branchCounts, warehouseCounts] = await Promise.all([
            Subscription.find({ company: { $in: ids } }).populate('plan', 'name key').select('company status currency billingCycle expiresAt trialEndsAt startedAt plan').lean(),
            User.aggregate([{ $match: { company: { $in: ids }, role: 'employee' } }, { $group: { _id: '$company', count: { $sum: 1 } } }]),
            Branch.aggregate([{ $match: { company: { $in: ids } } }, { $group: { _id: '$company', count: { $sum: 1 } } }]),
            Warehouse.aggregate([{ $match: { company: { $in: ids } } }, { $group: { _id: '$company', count: { $sum: 1 } } }])
        ]);
        const byCompany = rows => new Map(rows.map(row => [String(row._id), row.count]));
        const planByCompany = new Map(subscriptions.map(s => [String(s.company), s]));
        const emp = byCompany(employeeCounts), branches = byCompany(branchCounts), warehouses = byCompany(warehouseCounts);
        const employers = await User.find({ _id: { $in: companies.map(c => c.primaryEmployer).filter(Boolean) } }).select('company firstName lastName email lastLogin').lean();
        const employerByCompany = new Map(employers.map(user => [String(user.company), { name: `${user.firstName} ${user.lastName}`, email: user.email, lastLogin: user.lastLogin || null }]));
        res.json({ success: true, companies: companies.map(c => ({ ...c, employer: employerByCompany.get(String(c._id)) || null, subscription: planByCompany.get(String(c._id)) || null, employeeCount: emp.get(String(c._id)) || 0, branchCount: branches.get(String(c._id)) || 0, warehouseCount: warehouses.get(String(c._id)) || 0 })), total, page, pages: Math.ceil(total / limit) });
    } catch (e) { next(e); }
});

router.get('/companies/:id', platformPermission('company.read'), async (req, res, next) => {
    try {
        if (badId(req.params.id)) return res.status(400).json({ success: false, error: 'Invalid company ID' });
        const company = await Company.findById(req.params.id).select('name email phone address.country address.city isActive isOnboarding primaryEmployer createdAt updatedAt').lean();
        if (!company) return res.status(404).json({ success: false, error: 'Company not found' });
        const [employers, subscription, employeeCount, branchCount, warehouseCount, activeEmployeeCount, platformEvents, subscriptionHistory, branches, warehouses] = await Promise.all([
            User.find({ company: company._id, role: 'employer', isActive: true }).select('firstName lastName email phone lastLogin createdAt').limit(5).lean(),
            Subscription.findOne({ company: company._id }).populate('plan').lean(),
            User.countDocuments({ company: company._id, role: 'employee' }), Branch.countDocuments({ company: company._id }), Warehouse.countDocuments({ company: company._id }),
            User.countDocuments({ company: company._id, role: 'employee', isActive: true }),
            PlatformAuditLog.find({ company: company._id }).sort({ createdAt: -1 }).limit(20).select('action actorRole targetType outcome reason createdAt metadata').lean(),
            PlatformSubscriptionHistory.find({ company: company._id }).sort({ createdAt: -1 }).limit(50).populate('actor', 'name email role').lean(),
            Branch.find({ company: company._id, isDeleted: { $ne: true } }).select('_id name code type isActive address.city').sort({ name: 1 }).lean(),
            Warehouse.find({ company: company._id, isDeleted: { $ne: true } }).select('_id name code branch isCentral isDefault isActive address.city').populate('branch', 'name code').sort({ name: 1 }).lean()
        ]);
        const payments = subscription && (PLATFORM_ROLE_PERMISSIONS[req.platformAdmin.role] || []).some(permission => ['*', 'payment.read'].includes(permission)) ? await PlatformPayment.find({ company: company._id }).sort({ createdAt: -1 }).limit(20).select('reference amount currency method provider status createdAt verifiedAt').lean() : [];
        res.json({ success: true, company: { ...company, employers, subscription, branches, warehouses, usage: { employeeCount, activeEmployeeCount, branchCount, warehouseCount }, platformEvents, subscriptionHistory, platformPayments: payments } });
    } catch (e) { next(e); }
});

router.put('/companies/:id/status', platformPermission('company.status'), async (req, res, next) => {
    try {
        const status = req.body.status; const reason = String(req.body.reason || '').trim();
        if (badId(req.params.id)) return res.status(400).json({ success: false, error: 'Invalid company ID' });
        if (!['active', 'suspended'].includes(status)) return res.status(400).json({ success: false, error: 'Status must be active or suspended' });
        if (reason.length < 5) return res.status(400).json({ success: false, error: 'Enter a reason of at least five characters' });
        const company = await Company.findById(req.params.id).select('name isActive');
        if (!company) return res.status(404).json({ success: false, error: 'Company not found' });
        if (company.isActive === (status === 'active')) return res.status(409).json({ success: false, error: 'Company already has that access status' });
        company.isActive = status === 'active'; await company.save();
        const action = company.isActive ? 'COMPANY_ACCESS_REACTIVATED' : 'COMPANY_ACCESS_SUSPENDED';
        await audit(req, { action, targetType: 'company', targetId: String(company._id), company: company._id, reason, metadata: { isActive: company.isActive } });
        res.json({ success: true, company: { id: company._id, name: company.name, isActive: company.isActive } });
    } catch (e) { next(e); }
});

router.get('/admins', platformPermission('accounts.manage'), async (req, res, next) => {
    try {
        const { page, limit } = pageArgs(req.query); const filter = {};
        if (req.query.q) { const regex = new RegExp(escapeRegExp(String(req.query.q).slice(0, 100)), 'i'); filter.$or = [{ name: regex }, { email: regex }, { role: regex }]; }
        if (req.query.status === 'active') filter.isActive = true; if (req.query.status === 'inactive') filter.isActive = false;
        const [admins, total] = await Promise.all([PlatformAdmin.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit), PlatformAdmin.countDocuments(filter)]);
        const activity = admins.length ? await PlatformAuditLog.aggregate([{ $match: { actor: { $in: admins.map(a => a._id) } } }, { $group: { _id: '$actor', lastActivityAt: { $max: '$createdAt' } } }]) : [];
        const activityByAdmin = new Map(activity.map(row => [String(row._id), row.lastActivityAt]));
        res.json({ success: true, admins: admins.map(a => ({ ...publicAdmin(a), lastActivityAt: activityByAdmin.get(String(a._id)) || a.lastLoginAt || null })), total, page, pages: Math.ceil(total / limit) });
    }
    catch (e) { next(e); }
});
router.post('/admins', platformPermission('accounts.manage'), async (req, res, next) => {
    try {
        const name = String(req.body.name || '').trim(); const email = String(req.body.email || '').trim().toLowerCase(); const role = String(req.body.role || 'support_agent') === 'analytics_super_admin' ? 'super_admin' : String(req.body.role || 'support_agent');
        if (name.length < 2 || name.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !PLATFORM_ROLES.includes(role) || role === 'super_admin' && req.platformAdmin.role !== 'super_admin') return res.status(400).json({ success: false, error: 'Enter a valid name, email, and permitted platform role' });
        if (await PlatformAdmin.exists({ email })) return res.status(409).json({ success: false, error: 'A platform account already uses that email' });
        const initialPassword = temporaryPassword();
        const admin = await PlatformAdmin.create({ name, email, role, password: initialPassword, requirePasswordChange: true });
        await audit(req, { action: 'PLATFORM_ADMIN_CREATED', targetType: 'platform_account', targetId: String(admin._id), metadata: { role } });
        res.status(201).json({ success: true, admin: publicAdmin(admin), temporaryPassword: initialPassword });
    } catch (e) { next(e); }
});
router.patch('/admins/:id', platformPermission('accounts.manage'), async (req, res, next) => {
    try {
        if (badId(req.params.id)) return res.status(400).json({ success: false, error: 'Invalid platform account ID' });
        const admin = await PlatformAdmin.findById(req.params.id); if (!admin) return res.status(404).json({ success: false, error: 'Platform account not found' });
        const before = { role: admin.role, isActive: admin.isActive, name: admin.name };
        if (String(admin._id) === String(req.platformAdmin._id) && req.body.role !== undefined && req.body.role !== admin.role) return res.status(400).json({ success: false, error: 'You cannot change your own platform role' });
        if (req.body.name !== undefined) { const name = String(req.body.name).trim(); if (name.length < 2 || name.length > 120) return res.status(400).json({ success: false, error: 'Name must be between 2 and 120 characters' }); admin.name = name; }
        if (req.body.role !== undefined) { const requestedRole = req.body.role === 'analytics_super_admin' ? 'super_admin' : req.body.role; if (!PLATFORM_ROLES.includes(requestedRole) || requestedRole === 'super_admin' && req.platformAdmin.role !== 'super_admin') return res.status(400).json({ success: false, error: 'Invalid or unauthorized platform role' }); admin.role = requestedRole; }
        if (req.body.isActive !== undefined) { if (typeof req.body.isActive !== 'boolean') return res.status(400).json({ success: false, error: 'isActive must be a boolean' }); if (String(admin._id) === String(req.platformAdmin._id) && !req.body.isActive) return res.status(400).json({ success: false, error: 'You cannot deactivate your own account' }); admin.isActive = req.body.isActive; }
        if (admin.role !== 'super_admin' || !admin.isActive) { const remaining = await PlatformAdmin.countDocuments({ role: 'super_admin', isActive: true, _id: { $ne: admin._id } }); if (before.role === 'super_admin' && before.isActive && remaining === 0) return res.status(409).json({ success: false, error: 'At least one active Super Admin account must remain' }); }
        if (before.role !== admin.role || before.isActive !== admin.isActive) { admin.sessionVersion = (admin.sessionVersion || 0) + 1; await PlatformSession.updateMany({ admin: admin._id, revokedAt: null }, { $set: { revokedAt: new Date() } }); }
        await admin.save(); await audit(req, { action: 'PLATFORM_ADMIN_UPDATED', targetType: 'platform_account', targetId: String(admin._id), metadata: { before, after: { role: admin.role, isActive: admin.isActive, name: admin.name } } });
        res.json({ success: true, admin: publicAdmin(admin) });
    } catch (e) { next(e); }
});
router.post('/admins/:id/reset-access', platformPermission('accounts.manage'), async (req, res, next) => {
    try {
        if (badId(req.params.id)) return res.status(400).json({ success: false, error: 'Invalid platform account ID' });
        const admin = await PlatformAdmin.findById(req.params.id); if (!admin) return res.status(404).json({ success: false, error: 'Platform account not found' });
        const initialPassword = temporaryPassword(); admin.password = initialPassword; admin.requirePasswordChange = true; admin.sessionVersion = (admin.sessionVersion || 0) + 1; await admin.save();
        await PlatformSession.updateMany({ admin: admin._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
        await audit(req, { action: 'PLATFORM_ADMIN_ACCESS_RESET', targetType: 'platform_account', targetId: String(admin._id), metadata: { resetBy: String(req.platformAdmin._id) } });
        res.json({ success: true, temporaryPassword: initialPassword, admin: publicAdmin(admin) });
    } catch (e) { next(e); }
});
router.get('/admins/:id/sessions', platformPermission('accounts.manage'), async (req, res, next) => {
    try {
        if (badId(req.params.id)) return res.status(400).json({ success: false, error: 'Invalid platform account ID' });
        if (!await PlatformAdmin.exists({ _id: req.params.id })) return res.status(404).json({ success: false, error: 'Platform account not found' });
        const sessions = await PlatformSession.find({ admin: req.params.id, revokedAt: null, expiresAt: { $gt: new Date() } }).select('ipAddress userAgent createdAt expiresAt').sort({ createdAt: -1 }).limit(100).lean();
        res.json({ success: true, sessions });
    } catch (e) { next(e); }
});
router.get('/admins/:id/activity', platformPermission('accounts.manage'), async (req, res, next) => {
    try { if (badId(req.params.id)) return res.status(400).json({ success: false, error: 'Invalid platform account ID' }); const events = await PlatformAuditLog.find({ actor: req.params.id }).sort({ createdAt: -1 }).limit(100).select('action targetType targetId outcome reason ipAddress createdAt metadata').lean(); res.json({ success: true, events }); }
    catch (e) { next(e); }
});
router.delete('/admins/:id/sessions/:sessionId', platformPermission('accounts.manage'), async (req, res, next) => {
    try {
        if (badId(req.params.id) || badId(req.params.sessionId)) return res.status(400).json({ success: false, error: 'Invalid account or session ID' });
        const session = await PlatformSession.findOneAndUpdate({ _id: req.params.sessionId, admin: req.params.id, revokedAt: null }, { $set: { revokedAt: new Date() } }, { new: true });
        if (!session) return res.status(404).json({ success: false, error: 'Active session not found' });
        await audit(req, { action: 'PLATFORM_ADMIN_SESSION_REVOKED', targetType: 'platform_account', targetId: String(req.params.id), metadata: { sessionId: String(session._id) } });
        res.json({ success: true });
    } catch (e) { next(e); }
});
router.post('/admins/:id/revoke-sessions', platformPermission('accounts.manage'), async (req, res, next) => {
    try {
        if (badId(req.params.id)) return res.status(400).json({ success: false, error: 'Invalid platform account ID' });
        const admin = await PlatformAdmin.findById(req.params.id); if (!admin) return res.status(404).json({ success: false, error: 'Platform account not found' });
        admin.sessionVersion = (admin.sessionVersion || 0) + 1; await admin.save(); await PlatformSession.updateMany({ admin: admin._id, revokedAt: null }, { $set: { revokedAt: new Date() } }); await audit(req, { action: 'PLATFORM_ADMIN_SESSIONS_REVOKED', targetType: 'platform_account', targetId: String(admin._id) });
        res.json({ success: true, message: 'All sessions revoked' });
    } catch (e) { next(e); }
});

router.get('/subscriptions', platformPermission('subscription.read'), async (req, res, next) => {
    try {
        const { page, limit } = pageArgs(req.query); const filter = {};
        if (PLATFORM_ROLES.includes(req.platformAdmin.role) && req.query.status) filter.status = String(req.query.status);
        if (req.query.q) { const regex = new RegExp(escapeRegExp(String(req.query.q).slice(0, 100)), 'i'); const companies = await Company.find({ name: regex }).select('_id').lean(); filter.company = { $in: companies.map(c => c._id) }; }
        const [subscriptions, total] = await Promise.all([Subscription.find(filter).populate('company', 'name email isActive').populate('plan', 'name key prices').sort({ updatedAt: -1 }).skip((page - 1) * limit).limit(limit).lean(), Subscription.countDocuments(filter)]);
        res.json({ success: true, subscriptions, total, page, pages: Math.ceil(total / limit) });
    } catch (e) { next(e); }
});
router.get('/subscriptions/:id/history', platformPermission('subscription.read'), async (req, res, next) => {
    try { if (badId(req.params.id)) return res.status(400).json({ success: false, error: 'Invalid subscription ID' }); const subscription = await Subscription.findById(req.params.id).select('company'); if (!subscription) return res.status(404).json({ success: false, error: 'Subscription not found' }); const history = await PlatformSubscriptionHistory.find({ subscription: subscription._id }).sort({ createdAt: -1 }).limit(100).populate('actor', 'name email role').lean(); res.json({ success: true, history }); }
    catch (e) { next(e); }
});
router.post('/subscriptions/:id/extend', platformPermission('subscription.manage'), async (req, res, next) => {
    try {
        if (badId(req.params.id)) return res.status(400).json({ success: false, error: 'Invalid subscription ID' });
        const days = Number(req.body.days); const reason = String(req.body.reason || '').trim();
        if (!Number.isInteger(days) || days < 1 || days > 3650 || reason.length < 5) return res.status(400).json({ success: false, error: 'Enter 1–3650 days and a reason of at least five characters' });
        const subscription = await Subscription.findById(req.params.id).populate('plan'); if (!subscription) return res.status(404).json({ success: false, error: 'Subscription not found' });
        if (['cancelled', 'suspended'].includes(subscription.status)) return res.status(409).json({ success: false, error: 'Cancelled or suspended subscriptions cannot be extended' });
        const before = { status: subscription.status, expiresAt: subscription.expiresAt };
        subscription.expiresAt = new Date(Math.max(Date.now(), subscription.expiresAt?.getTime() || 0) + days * 86400000); subscription.status = 'active'; subscription.accessPolicy = 'full'; subscription.startedAt ||= new Date(); await subscription.save();
        await platformService.snapshotSubscription(req, subscription, 'ADMIN_EXTENSION', reason);
        await audit(req, { action: 'SUBSCRIPTION_EXTENDED', targetType: 'subscription', targetId: String(subscription._id), company: subscription.company, reason, metadata: { days, before, expiresAt: subscription.expiresAt } });
        res.json({ success: true, subscription });
    } catch (e) { next(e); }
});
router.post('/subscriptions/:id/status', platformPermission('subscription.manage'), async (req, res, next) => {
    try {
        if (badId(req.params.id)) return res.status(400).json({ success: false, error: 'Invalid subscription ID' });
        const status = String(req.body.status || ''); const reason = String(req.body.reason || '').trim();
        if (!['past_due', 'grace_period', 'suspended', 'cancelled'].includes(status) || reason.length < 5) return res.status(400).json({ success: false, error: 'Choose a supported status and enter a reason of at least five characters' });
        const subscription = await Subscription.findById(req.params.id); if (!subscription) return res.status(404).json({ success: false, error: 'Subscription not found' });
        const before = subscription.status; subscription.status = status; subscription.accessPolicy = status === 'grace_period' || status === 'past_due' ? 'read_only' : 'restricted'; if (status === 'cancelled') { subscription.cancelledAt = new Date(); subscription.cancelledBy = req.platformAdmin._id; } await subscription.save();
        await platformService.snapshotSubscription(req, subscription, 'ADMIN_STATUS_CHANGE', reason); await audit(req, { action: 'SUBSCRIPTION_STATUS_CHANGED', targetType: 'subscription', targetId: String(subscription._id), company: subscription.company, reason, metadata: { before, after: status } });
        res.json({ success: true, subscription });
    } catch (e) { next(e); }
});

router.put('/subscriptions/:id/plan', platformPermission('subscription.manage'), async (req, res, next) => {
    try {
        if (badId(req.params.id)) return res.status(400).json({ success: false, error: 'Invalid subscription ID' });
        const planId = String(req.body.planId || '');
        const reason = String(req.body.reason || '').trim();
        if (badId(planId) || reason.length < 5) return res.status(400).json({ success: false, error: 'Choose a valid plan and enter a reason of at least five characters' });
        const [subscription, plan] = await Promise.all([Subscription.findById(req.params.id).populate('plan'), SubscriptionPlan.findOne({ _id: planId, active: true })]);
        if (!subscription) return res.status(404).json({ success: false, error: 'Subscription not found' });
        if (!plan) return res.status(404).json({ success: false, error: 'Active subscription plan not found' });
        const before = { plan: subscription.plan?._id || subscription.plan, planName: subscription.plan?.name || null, status: subscription.status, accessPolicy: subscription.accessPolicy };
        subscription.plan = plan._id;
        // A plan change never silently grants access to an unpaid account.
        if (['trial', 'active'].includes(subscription.status)) subscription.accessPolicy = 'full';
        await subscription.save();
        await syncPlanFeaturesToCompanies(plan._id, plan.features, plan.aiServices);
        await platformService.snapshotSubscription(req, subscription, 'ADMIN_PLAN_CHANGE', reason);
        await audit(req, { action: 'SUBSCRIPTION_PLAN_CHANGED', targetType: 'subscription', targetId: String(subscription._id), company: subscription.company, reason, metadata: { before, after: { plan: plan._id, planName: plan.name, status: subscription.status, accessPolicy: subscription.accessPolicy } } });
        res.json({ success: true, subscription: await Subscription.findById(subscription._id).populate('plan') });
    } catch (e) { next(e); }
});

router.get('/payments', platformPermission('payment.read'), async (req, res, next) => {
    try {
        const { page, limit } = pageArgs(req.query); const filter = {};
        if (req.query.status) filter.status = String(req.query.status);
        if (req.query.currency && ['XAF', 'XOF', 'USD'].includes(req.query.currency)) filter.currency = req.query.currency;
        if (req.query.q) { const regex = new RegExp(escapeRegExp(String(req.query.q).slice(0, 100)), 'i'); const companies = await Company.find({ name: regex }).select('_id').lean(); filter.$or = [{ reference: regex }, { company: { $in: companies.map(c => c._id) } }]; }
        const [payments, total] = await Promise.all([PlatformPayment.find(filter).populate('company', 'name').populate('subscription', 'status billingCycle plan').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(), PlatformPayment.countDocuments(filter)]);
        res.json({ success: true, payments, total, page, pages: Math.ceil(total / limit) });
    } catch (e) { next(e); }
});
router.get('/payments/export.csv', platformPermission('payment.read'), async (req, res, next) => {
    try {
        const filter = {}; if (req.query.status) filter.status = String(req.query.status); if (req.query.currency && ['XAF', 'XOF', 'USD'].includes(req.query.currency)) filter.currency = req.query.currency;
        if (req.query.q) { const regex = new RegExp(escapeRegExp(String(req.query.q).slice(0, 100)), 'i'); const companies = await Company.find({ name: regex }).select('_id').lean(); filter.$or = [{ reference: regex }, { company: { $in: companies.map(c => c._id) } }]; }
        const payments = await PlatformPayment.find(filter).populate('company', 'name').sort({ createdAt: -1 }).limit(10000).lean();
        const cell = value => `"${String(value ?? '').replace(/"/g, '""')}"`;
        const lines = [['Reference', 'Company', 'Amount', 'Currency', 'Method', 'Provider', 'Status', 'Date'].map(cell).join(','), ...payments.map(p => [p.reference, p.company?.name, p.amount, p.currency, p.method, p.provider, p.status, p.createdAt?.toISOString()].map(cell).join(','))];
        res.type('text/csv').attachment('stockguardpro-platform-payments.csv').send(lines.join('\r\n'));
    } catch (e) { next(e); }
});
router.post('/payments/:id/verify', platformPermission('payment.review'), async (req, res, next) => {
    try { if (badId(req.params.id)) return res.status(400).json({ success: false, error: 'Invalid payment ID' }); const result = await platformService.reviewPlatformPayment(req, req.params.id, 'verify'); res.json({ success: true, payment: result.payment, subscription: result.subscription }); }
    catch (e) { if (e.status) return res.status(e.status).json({ success: false, error: e.message }); next(e); }
});
router.post('/payments/:id/reject', platformPermission('payment.review'), async (req, res, next) => {
    try { if (badId(req.params.id)) return res.status(400).json({ success: false, error: 'Invalid payment ID' }); const result = await platformService.reviewPlatformPayment(req, req.params.id, 'reject', req.body.reason); res.json({ success: true, payment: result.payment }); }
    catch (e) { if (e.status) return res.status(e.status).json({ success: false, error: e.message }); next(e); }
});
router.post('/payments/:id/refund', platformPermission('payment.review'), async (req, res, next) => {
    try {
        if (badId(req.params.id)) return res.status(400).json({ success: false, error: 'Invalid payment ID' });
        const reason = String(req.body.reason || '').trim();
        if (reason.length < 5) return res.status(400).json({ success: false, error: 'A refund reason is required' });
        const payment = await PlatformPayment.findOneAndUpdate({ _id: req.params.id, status: 'verified' }, { $set: { status: 'refunded', refundReason: reason.slice(0, 500), verifiedAt: new Date() } }, { new: true, runValidators: true }).populate('company', 'name');
        if (!payment) return res.status(409).json({ success: false, error: 'Only verified payments can be refunded, or the payment was already updated' });
        await audit(req, { action: 'PLATFORM_PAYMENT_REFUNDED', targetType: 'platform_payment', targetId: String(payment._id), company: payment.company?._id || payment.company, reason, metadata: { amount: payment.amount, currency: payment.currency } });
        res.json({ success: true, payment });
    } catch (e) { next(e); }
});

router.get('/audit', platformPermission('platform.audit.read'), async (req, res, next) => {
    try {
        const { page, limit } = pageArgs(req.query); const query = {};
        for (const field of ['action', 'actorRole', 'targetType', 'outcome']) if (req.query[field]) query[field] = String(req.query[field]).slice(0, 80);
        if (req.query.companyId && !badId(req.query.companyId)) query.company = req.query.companyId;
        if (req.query.from || req.query.to) { query.createdAt = {}; if (req.query.from && !Number.isNaN(Date.parse(req.query.from))) query.createdAt.$gte = new Date(req.query.from); if (req.query.to && !Number.isNaN(Date.parse(req.query.to))) query.createdAt.$lte = new Date(req.query.to); }
        const [events, total] = await Promise.all([PlatformAuditLog.find(query).populate('actor', 'name email role').populate('company', 'name').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(), PlatformAuditLog.countDocuments(query)]);
        res.json({ success: true, events, total, page, pages: Math.ceil(total / limit) });
    } catch (e) { next(e); }
});
router.get('/audit/export.csv', platformPermission('platform.audit.read'), async (req, res, next) => {
    try {
        const query = {}; if (req.query.action) query.action = String(req.query.action).slice(0, 80); if (req.query.actorRole) query.actorRole = String(req.query.actorRole).slice(0, 80); if (req.query.targetType) query.targetType = String(req.query.targetType).slice(0, 80);
        if (req.query.from || req.query.to) { query.createdAt = {}; if (req.query.from && !Number.isNaN(Date.parse(req.query.from))) query.createdAt.$gte = new Date(req.query.from); if (req.query.to && !Number.isNaN(Date.parse(req.query.to))) query.createdAt.$lte = new Date(req.query.to); }
        const events = await PlatformAuditLog.find(query).populate('actor', 'name email role').populate('company', 'name').sort({ createdAt: -1 }).limit(10000).lean();
        const cell = value => `"${String(value ?? '').replace(/"/g, '""')}"`;
        const lines = [['Event ID','Timestamp','Actor','Role','Action','Target Type','Target ID','Company','Outcome','Reason','IP'].map(cell).join(','), ...events.map(e => [e._id, e.createdAt?.toISOString(), e.actor?.name || e.actorRole, e.actorRole, e.action, e.targetType, e.targetId, e.company?.name, e.outcome, e.reason, e.ipAddress].map(cell).join(','))];
        res.type('text/csv').attachment('stockguardpro-platform-audit.csv').send(lines.join('\r\n'));
    } catch (e) { next(e); }
});

router.get('/plans', platformPermission('subscription.read'), async (req, res, next) => { try { res.json({ success: true, plans: await SubscriptionPlan.find().sort({ key: 1 }).lean(), aiServiceCatalog: AI_SERVICE_CATALOG }); } catch (e) { next(e); } });
router.post('/plans', platformPermission('plan.manage'), async (req, res, next) => {
    try {
        const key = String(req.body.key || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '-');
        const name = String(req.body.name || '').trim();
        if (!/^[a-z0-9_-]{2,60}$/.test(key) || name.length < 2 || name.length > 100 || !validPlanPrices(req.body.prices) || !validPlanLimits(req.body.limits)) return res.status(400).json({ success: false, error: 'Provide a plan key and name with valid non-negative prices and limits' });
        const features = Array.isArray(req.body.features) ? [...new Set(req.body.features.map(v => String(v).trim()).filter(Boolean))] : [];
        const aiServices = validatePlanAIServices(req.body.aiServices, features);
        if (aiServices.error) return res.status(400).json({ success: false, error: aiServices.error });
        const plan = await SubscriptionPlan.create({ key, name, features, aiServices: aiServices.value, limits: req.body.limits && typeof req.body.limits === 'object' ? req.body.limits : {}, prices: req.body.prices || {}, active: req.body.active !== false });
        await audit(req, { action: 'PLAN_CREATED', targetType: 'system', targetId: String(plan._id), metadata: { key, name } });
        res.status(201).json({ success: true, plan });
    } catch (e) { if (e.code === 11000) return res.status(409).json({ success: false, error: 'Plan key already exists' }); next(e); }
});
router.put('/plans/:id', platformPermission('plan.manage'), async (req, res, next) => {
    try {
        if (badId(req.params.id)) return res.status(400).json({ success: false, error: 'Invalid plan ID' });
        const plan = await SubscriptionPlan.findById(req.params.id); if (!plan) return res.status(404).json({ success: false, error: 'Plan not found' });
        if (req.body.prices !== undefined && !validPlanPrices(req.body.prices) || req.body.limits !== undefined && !validPlanLimits(req.body.limits)) return res.status(400).json({ success: false, error: 'Prices and limits must be non-negative numbers' });
        if (req.body.features !== undefined && (!Array.isArray(req.body.features) || req.body.features.length > 100)) return res.status(400).json({ success: false, error: 'Features must be an array with at most 100 items' });
        const nextFeatures = req.body.features === undefined ? plan.features : req.body.features;
        const aiServices = req.body.aiServices === undefined && req.body.features === undefined ? { value: plan.aiServices } : validatePlanAIServices(req.body.aiServices, nextFeatures);
        if (aiServices.error) return res.status(400).json({ success: false, error: aiServices.error });
        const before = { name: plan.name, active: plan.active, prices: plan.prices, limits: Object.fromEntries(plan.limits || []), features: plan.features };
        if (req.body.name !== undefined) { const name = String(req.body.name).trim(); if (name.length < 2 || name.length > 100) return res.status(400).json({ success: false, error: 'Plan name must contain 2 to 100 characters' }); plan.name = name; }
        if (req.body.active !== undefined) plan.active = Boolean(req.body.active);
        if (req.body.prices !== undefined) plan.prices = req.body.prices;
        if (req.body.limits !== undefined) plan.limits = req.body.limits;
        if (req.body.features !== undefined) plan.features = req.body.features.map(v => String(v).trim().slice(0, 100)).filter(Boolean);
        if (req.body.aiServices !== undefined || req.body.features !== undefined) plan.aiServices = aiServices.value;
        await plan.save();
        if (req.body.features !== undefined || req.body.aiServices !== undefined) await syncPlanFeaturesToCompanies(plan._id, plan.features, plan.aiServices);
        await audit(req, { action: 'PLAN_UPDATED', targetType: 'system', targetId: String(plan._id), metadata: { before, after: { name: plan.name, active: plan.active, features: plan.features, aiServices: plan.aiServices, limits: Object.fromEntries(plan.limits || []) } } });
        res.json({ success: true, plan });
    } catch (e) { next(e); }
});

router.get('/analytics/export.csv', platformPermission('analytics.read'), async (req, res, next) => {
    try {
        const from = req.query.from && !Number.isNaN(Date.parse(req.query.from)) ? new Date(req.query.from) : new Date(Date.now() - 365 * 86400000);
        const to = req.query.to && !Number.isNaN(Date.parse(req.query.to)) ? new Date(req.query.to) : new Date();
        const rows = await Company.aggregate([
            { $match: { createdAt: { $gte: from, $lte: to } } },
            { $lookup: { from: Subscription.collection.name, localField: '_id', foreignField: 'company', as: 'subscriptions' } },
            { $unwind: { path: '$subscriptions', preserveNullAndEmptyArrays: true } },
            { $lookup: { from: SubscriptionPlan.collection.name, localField: 'subscriptions.plan', foreignField: '_id', as: 'plan' } },
            { $unwind: { path: '$plan', preserveNullAndEmptyArrays: true } },
            { $project: { company: '$name', country: '$address.country', status: { $cond: ['$isActive', 'active', 'suspended'] }, registeredAt: '$createdAt', plan: '$plan.key', subscriptionStatus: '$subscriptions.status' } },
            { $sort: { registeredAt: -1 } }
        ]);
        const csv = ['Company,Country,Account status,Registered at,Plan,Subscription status', ...rows.map(row => [row.company, row.country || '', row.status, row.registeredAt?.toISOString() || '', row.plan || '', row.subscriptionStatus || ''].map(value => `"${String(value).replaceAll('"', '""')}"`).join(','))].join('\r\n');
        await audit(req, { action: 'PLATFORM_ANALYTICS_EXPORTED', targetType: 'system', metadata: { from, to, rows: rows.length } });
        res.type('text/csv').attachment('stockguardpro-analytics.csv').send(csv);
    } catch (e) { next(e); }
});

router.get('/usage', platformPermission('analytics.read'), async (req, res, next) => {
    try {
        const since = new Date(Date.now() - 30 * 86400000);
        const [companies, activeCompanies, users, activeUsers, employees, branches, warehouses, recentApiEvents] = await Promise.all([
            Company.countDocuments(), Company.countDocuments({ isActive: true }), User.countDocuments(), User.countDocuments({ lastLogin: { $gte: since } }),
            User.countDocuments({ role: 'employee' }), Branch.countDocuments(), Warehouse.countDocuments(), PlatformAuditLog.countDocuments({ createdAt: { $gte: since } })
        ]);
        res.json({ success: true, period: { from: since, to: new Date() }, metrics: { companies, activeCompanies, users, activeUsers30d: activeUsers, employees, branches, warehouses, platformEvents30d: recentApiEvents, apiRequests: null, storageUsage: null, responseTime: null }, note: 'Usage metrics are platform metadata. API request volume and storage totals require a configured telemetry and object-storage provider.' });
    } catch (e) { next(e); }
});

router.get('/analytics', platformPermission('analytics.read'), async (req, res, next) => {
    try {
        const from = req.query.from && !Number.isNaN(Date.parse(req.query.from)) ? new Date(req.query.from) : new Date(Date.now() - 365 * 86400000);
        const to = req.query.to && !Number.isNaN(Date.parse(req.query.to)) ? new Date(req.query.to) : new Date();
        const [registrations, planDistribution, subscriptionStatuses, collections, countries, engagement, accountStatuses, billingSubscriptions, verifiedPayments, refundedPayments] = await Promise.all([
            Company.aggregate([{ $match: { createdAt: { $gte: from, $lte: to } } }, { $group: { _id: { $dateToString: { date: '$createdAt', format: '%Y-%m' } }, count: { $sum: 1 } } }, { $sort: { _id: 1 } }]),
            Subscription.aggregate([{ $group: { _id: '$plan', count: { $sum: 1 } } }, { $lookup: { from: SubscriptionPlan.collection.name, localField: '_id', foreignField: '_id', as: 'plan' } }, { $unwind: { path: '$plan', preserveNullAndEmptyArrays: true } }, { $project: { name: '$plan.name', count: 1 } }, { $sort: { count: -1 } }]),
            Subscription.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
            PlatformPayment.aggregate([{ $match: { status: 'verified', createdAt: { $gte: from, $lte: to } } }, { $group: { _id: '$currency', gross: { $sum: '$amount' }, count: { $sum: 1 } } }]),
            Company.aggregate([{ $group: { _id: '$address.country', count: { $sum: 1 } } }, { $sort: { count: -1 } }, { $limit: 50 }]),
            User.aggregate([{ $match: { lastLogin: { $gte: from, $lte: to } } }, { $group: { _id: { $dateToString: { date: '$lastLogin', format: '%Y-%m' } }, count: { $sum: 1 } } }, { $sort: { _id: 1 } }]),
            Company.aggregate([{ $group: { _id: { $cond: ['$isActive', 'active', 'suspended'] }, count: { $sum: 1 } } }, { $sort: { count: -1 } }]),
            Subscription.find({ status: 'active' }).populate('plan', 'prices').select('billingCycle currency plan').lean(),
            PlatformPayment.find({ status: 'verified', createdAt: { $gte: from, $lte: to } }).select('amount currency providerFee').lean(),
            PlatformPayment.find({ status: 'refunded', createdAt: { $gte: from, $lte: to } }).select('amount currency providerFee').lean()
        ]);
        const recurring = { MRR: {}, ARR: {} };
        billingSubscriptions.forEach(subscription => { const amount = Number(subscription.plan?.prices?.[subscription.currency]?.[subscription.billingCycle] || 0); const monthly = subscription.billingCycle === 'annual' ? amount / 12 : amount; recurring.MRR[subscription.currency] = (recurring.MRR[subscription.currency] || 0) + monthly; recurring.ARR[subscription.currency] = (recurring.ARR[subscription.currency] || 0) + monthly * 12; });
        const sumByCurrency = rows => rows.reduce((result, row) => { result[row.currency] = (result[row.currency] || 0) + Number(row.amount || 0); return result; }, {});
        const gross = sumByCurrency(verifiedPayments); const refunds = sumByCurrency(refundedPayments); const fees = verifiedPayments.reduce((result, row) => { result[row.currency] = (result[row.currency] || 0) + Number(row.providerFee || 0); return result; }, {});
        const net = Object.fromEntries([...new Set([...Object.keys(gross), ...Object.keys(refunds), ...Object.keys(fees)])].map(currency => [currency, (gross[currency] || 0) - (refunds[currency] || 0) - (fees[currency] || 0)]));
        res.json({ success: true, period: { from, to }, registrations, planDistribution, subscriptionStatuses, platformCollections: collections, countries, engagement, accountStatuses, recurringRevenue: recurring, refunds, providerFees: fees, netPlatformReceipts: net, trialConversions: await Subscription.countDocuments({ status: 'active', trialEndsAt: { $gte: from, $lte: to } }), renewals: await PlatformPayment.countDocuments({ status: 'verified', createdAt: { $gte: from, $lte: to } }), cancellations: await Subscription.countDocuments({ status: 'cancelled', cancelledAt: { $gte: from, $lte: to } }), note: 'Analytics contain platform metadata and verified platform collections only. Company transaction, payroll, inventory and accounting data are excluded.' });
    } catch (e) { next(e); }
});

const workspacePermissions = Object.freeze({ support_ticket: 'support.read', announcement: 'announcement.manage', feature_flag: 'feature.manage', integration: 'integration.manage', incident: 'incident.manage', release: 'release.manage', api_client: 'api.manage', data_request: 'datarequest.manage', feedback: 'support.manage' });
const workspaceReadPermissions = Object.freeze({ support_ticket: 'support.read', announcement: 'announcement.read', feature_flag: 'feature.read', integration: 'integration.read', incident: 'incident.read', release: 'release.read', api_client: 'api.read', data_request: 'datarequest.read', feedback: 'support.read' });
const validKinds = Object.keys(workspacePermissions);
const workspaceStatuses = Object.freeze({ support_ticket: ['open','in_progress','waiting_company','resolved','closed'], announcement: ['draft','scheduled','published','inactive'], feature_flag: ['active','inactive'], integration: ['configured','unconfigured','disabled'], incident: ['open','in_progress','resolved','closed'], release: ['draft','scheduled','released','rolled_back'], api_client: ['active','inactive','revoked'], data_request: ['pending','processing','completed','rejected'], feedback: ['open','reviewed','planned','declined'] });
router.get('/workspace/:kind', async (req, res, next) => {
    try {
        const kind = req.params.kind; if (!validKinds.includes(kind)) return res.status(404).json({ success: false, error: 'Unknown platform workspace section' });
        const allowedPermission = workspaceReadPermissions[kind];
        const middleware = platformPermission(allowedPermission);
        middleware(req, res, async error => {
            if (error) return next(error);
            try {
                const { page, limit } = pageArgs(req.query); const filter = { kind };
                if (req.query.status) filter.status = String(req.query.status).slice(0, 40);
                const [records, total] = await Promise.all([PlatformWorkspaceRecord.find(filter).populate('company', 'name').populate('assignedTo', 'name email').sort({ updatedAt: -1 }).skip((page - 1) * limit).limit(limit).lean(), PlatformWorkspaceRecord.countDocuments(filter)]);
                res.json({ success: true, records, total, page, pages: Math.ceil(total / limit) });
            } catch (e) { next(e); }
        });
    } catch (e) { next(e); }
});
router.post('/workspace/:kind', async (req, res, next) => {
    try {
        const kind = req.params.kind; if (!validKinds.includes(kind)) return res.status(404).json({ success: false, error: 'Unknown platform workspace section' });
        const allowedPermission = kind === 'support_ticket' ? 'support.manage' : workspacePermissions[kind];
        return platformPermission(allowedPermission)(req, res, async error => {
            if (error) return next(error);
            try {
                const title = String(req.body.title || '').trim(); if (title.length < 2) return res.status(400).json({ success: false, error: 'Title is required' });
                const status = String(req.body.status || (kind === 'announcement' ? 'draft' : kind === 'feature_flag' ? 'inactive' : kind === 'integration' ? 'unconfigured' : 'open'));
                if (!workspaceStatuses[kind].includes(status)) return res.status(400).json({ success: false, error: 'Invalid status for this platform section' });
                const record = await PlatformWorkspaceRecord.create({ kind, title, body: String(req.body.body || '').slice(0, 12000), status, priority: ['low','normal','high','critical'].includes(req.body.priority) ? req.body.priority : 'normal', category: String(req.body.category || '').slice(0, 80), company: badId(req.body.companyId) ? null : req.body.companyId, assignedTo: badId(req.body.assignedTo) ? null : req.body.assignedTo, visibility: req.body.visibility === 'public' ? 'public' : 'internal', target: req.body.target && typeof req.body.target === 'object' ? req.body.target : {}, metadata: req.body.metadata && typeof req.body.metadata === 'object' ? req.body.metadata : {}, scheduledAt: req.body.scheduledAt ? new Date(req.body.scheduledAt) : null, createdBy: req.platformAdmin._id, updatedBy: req.platformAdmin._id });
                await audit(req, { action: `PLATFORM_${kind.toUpperCase()}_CREATED`, targetType: 'system', targetId: String(record._id), company: record.company, metadata: { status: record.status } });
                res.status(201).json({ success: true, record });
            } catch (e) { next(e); }
        });
    } catch (e) { next(e); }
});
router.patch('/workspace/:kind/:id', async (req, res, next) => {
    try {
        const kind = req.params.kind; if (!validKinds.includes(kind) || badId(req.params.id)) return res.status(400).json({ success: false, error: 'Invalid workspace record' });
        const allowedPermission = kind === 'support_ticket' ? 'support.manage' : workspacePermissions[kind];
        return platformPermission(allowedPermission)(req, res, async error => {
            if (error) return next(error);
            try {
                const record = await PlatformWorkspaceRecord.findOne({ _id: req.params.id, kind }); if (!record) return res.status(404).json({ success: false, error: 'Workspace record not found' });
                if (req.body.status !== undefined && !workspaceStatuses[kind].includes(String(req.body.status))) return res.status(400).json({ success: false, error: 'Invalid status for this platform section' });
                for (const key of ['title','body','status','priority','category','visibility','target','metadata','scheduledAt','publishedAt','expiresAt']) if (req.body[key] !== undefined) record[key] = req.body[key];
                if (req.body.assignedTo !== undefined) record.assignedTo = badId(req.body.assignedTo) ? null : req.body.assignedTo;
                if (kind === 'support_ticket' && req.body.comment) record.comments.push({ authorAdmin: req.platformAdmin._id, authorType: 'platform', body: String(req.body.comment).trim().slice(0, 4000), internal: !!req.body.internal });
                record.updatedBy = req.platformAdmin._id; await record.save();
                await audit(req, { action: `PLATFORM_${kind.toUpperCase()}_UPDATED`, targetType: 'system', targetId: String(record._id), company: record.company, metadata: { status: record.status } });
                res.json({ success: true, record });
            } catch (e) { next(e); }
        });
    } catch (e) { next(e); }
});

router.get('/system/health', platformPermission('health.read'), async (req, res, next) => {
    try {
        let dbStats = null; let dbResponseMs = null; let dbStatus = 'unavailable';
        if (mongoose.connection.readyState === 1) {
            const started = process.hrtime.bigint();
            try { dbStats = await mongoose.connection.db.stats(); dbResponseMs = Number(process.hrtime.bigint() - started) / 1e6; dbStatus = 'healthy'; } catch { dbStatus = 'warning'; }
        }
        const backupDir = path.resolve(process.env.BACKUP_DIR || path.join(__dirname, '../backups'));
        let backups = { configured: false, count: 0, bytes: null, latestAt: null };
        try { const files = fs.readdirSync(backupDir).filter(file => file.endsWith('.archive.gz')).map(file => ({ name: file, stat: fs.statSync(path.join(backupDir, file)) })).sort((a,b) => b.stat.mtimeMs-a.stat.mtimeMs); backups = { configured: files.length > 0, count: files.length, bytes: files.reduce((n,f)=>n+f.stat.size,0), latestAt: files[0]?.stat.mtime || null }; } catch {}
        const [archiveStats, archiveFailures] = await Promise.all([
            ArchiveRecord.aggregate([{ $group: { _id: '$recordType', count: { $sum: 1 }, payloadBytes: { $sum: { $bsonSize: '$payload' } } } }, { $sort: { count: -1 } }]),
            ArchiveProgress.countDocuments({ lastErrorAt: { $ne: null } })
        ]);
        res.json({ success: true, checkedAt: new Date(), api: 'healthy', database: { status: dbStatus, responseMs: dbResponseMs, dbSizeBytes: dbStats?.dataSize ?? null, storageBytes: dbStats?.storageSize ?? null, indexesBytes: dbStats?.indexSize ?? null, collections: dbStats?.collections ?? null, objects: dbStats?.objects ?? null }, process: { uptimeSeconds: Math.floor(process.uptime()), memory: process.memoryUsage(), cpu: process.cpuUsage(), node: process.version, platform: process.platform, loadAverage: os.loadavg(), totalMemory: os.totalmem(), freeMemory: os.freemem() }, backups: { ...backups, mode: backups.configured ? 'local-files-detected' : 'manual-or-unconfigured', independentStorageVerified: false }, archives: { byRecordType: archiveStats, failedCompanyCategoryJobs: archiveFailures }, integrations: { objectStorage: !!process.env.BACKUP_OBJECT_STORAGE, emailProvider: !!process.env.EMAIL_PROVIDER, paymentProvider: !!process.env.PAYMENT_PROVIDER }, note: 'Archive figures are metadata only and expose no records or financial contents. CPU usage is cumulative process accounting on this host; Atlas tier and external backup health are not available from this process.' });
    } catch (e) { next(e); }
});

router.get('/security/sessions', platformPermission('security.read'), async (req, res, next) => { try { const sessions = await PlatformSession.find({ revokedAt: null, expiresAt: { $gt: new Date() } }).populate('admin', 'name email role isActive').sort({ createdAt: -1 }).limit(500).lean(); res.json({ success: true, sessions }); } catch (e) { next(e); } });
router.delete('/security/sessions/:id', platformPermission('accounts.manage'), async (req, res, next) => { try { if (badId(req.params.id)) return res.status(400).json({ success: false, error: 'Invalid session ID' }); const session = await PlatformSession.findOneAndUpdate({ _id: req.params.id, revokedAt: null }, { $set: { revokedAt: new Date() } }, { new: true }); if (!session) return res.status(404).json({ success: false, error: 'Active session not found' }); await audit(req, { action: 'PLATFORM_ADMIN_SESSION_REVOKED', targetType: 'platform_account', targetId: String(session.admin), metadata: { sessionId: String(session._id) } }); res.json({ success: true }); } catch (e) { next(e); } });
router.get('/settings', platformPermission('settings.read', 'settings.manage'), async (req, res, next) => {
    try {
        const saved = await PlatformSetting.findOne({ key: 'global' }).lean();
        const settings = { platformName: saved?.platformName || process.env.PLATFORM_NAME || 'StockGuardPro', contactEmail: saved?.contactEmail || process.env.PLATFORM_CONTACT_EMAIL || '', supportUrl: saved?.supportUrl || process.env.PLATFORM_SUPPORT_URL || '', defaultLanguage: saved?.defaultLanguage || process.env.DEFAULT_LANGUAGE || 'en', supportedLanguages: saved?.supportedLanguages || ['en', 'fr'], translations: saved?.translations || {}, timezone: saved?.timezone || process.env.TZ || 'UTC', trialDays: saved?.trialDays ?? Number(process.env.TRIAL_DAYS || 21), gracePeriodDays: saved?.gracePeriodDays ?? Number(process.env.SUBSCRIPTION_GRACE_DAYS || 3), mobileMoneyUssdCode: saved?.mobileMoneyUssdCode || process.env.MOBILE_MONEY_USSD_CODE || '*126#', secretConfiguration: { platformJwt: !!process.env.PLATFORM_JWT_SECRET, paymentProvider: hasConfiguredProvider(), emailProvider: !!process.env.EMAIL_PROVIDER_SECRET, backupStorage: !!process.env.BACKUP_STORAGE_SECRET }, paymentProviders: getPaymentProviderStatus() };
        res.json({ success: true, settings, editableInDashboard: ['platformName','contactEmail','supportUrl','defaultLanguage','timezone','trialDays','gracePeriodDays','mobileMoneyUssdCode'] });
    } catch (err) { next(err); }
});
router.put('/settings', platformPermission('settings.manage'), async (req, res, next) => {
    try {
        const allowed = ['platformName','contactEmail','supportUrl','defaultLanguage','supportedLanguages','translations','timezone','trialDays','gracePeriodDays','mobileMoneyUssdCode'];
        const updates = {};
        for (const key of allowed) if (req.body[key] !== undefined) updates[key] = key === 'supportedLanguages' ? [...new Set((Array.isArray(req.body[key]) ? req.body[key] : String(req.body[key]).split(',')).map(v => String(v).trim().toLowerCase()).filter(v => /^[a-z]{2,10}(-[a-z]{2,10})?$/.test(v)))] : typeof req.body[key] === 'number' ? req.body[key] : String(req.body[key]).trim();
        if (updates.supportedLanguages && !updates.supportedLanguages.includes('en')) return res.status(400).json({ success: false, error: 'English must remain enabled as the fallback language' });
        if (req.body.translations !== undefined) {
            if (!req.body.translations || typeof req.body.translations !== 'object' || Array.isArray(req.body.translations)) return res.status(400).json({ success: false, error: 'Translations must be an object grouped by language code' });
            const existing = await PlatformSetting.findOne({ key: 'global' }).select('supportedLanguages').lean();
            const languages = updates.supportedLanguages || existing?.supportedLanguages || ['en', 'fr'];
            const entries = Object.entries(req.body.translations);
            if (entries.some(([language, values]) => !languages.includes(language) || !values || typeof values !== 'object' || Array.isArray(values) || Object.keys(values).length > 5000 || Object.entries(values).some(([key, value]) => String(key).length > 160 || typeof value !== 'string' || value.length > 500))) return res.status(400).json({ success: false, error: 'Translation entries are invalid or exceed the allowed limits' });
            updates.translations = req.body.translations;
        }
        if (updates.platformName !== undefined && (updates.platformName.length < 2 || updates.platformName.length > 120 || /[\u0000-\u001f\u007f]/.test(updates.platformName))) return res.status(400).json({ success: false, error: 'Platform name must be 2 to 120 printable characters' });
        if (updates.contactEmail && !/^\S+@\S+\.\S+$/.test(updates.contactEmail)) return res.status(400).json({ success: false, error: 'Contact email is invalid' });
        for (const key of ['trialDays','gracePeriodDays']) if (updates[key] !== undefined && (!Number.isInteger(Number(updates[key])) || Number(updates[key]) < 0)) return res.status(400).json({ success: false, error: `${key} must be a non-negative whole number` });
        if (updates.mobileMoneyUssdCode !== undefined && (updates.mobileMoneyUssdCode.length < 2 || updates.mobileMoneyUssdCode.length > 80 || !/^[0-9*#()+\-\s]+$/.test(updates.mobileMoneyUssdCode))) return res.status(400).json({ success: false, error: 'Enter a valid mobile-money USSD code, for example *126#' });
        const settings = await PlatformSetting.findOneAndUpdate({ key: 'global' }, { $set: { ...updates, updatedBy: req.platformAdmin._id } }, { upsert: true, new: true, runValidators: true });
        if (updates.platformName !== undefined) clearPlatformNameCache();
        await audit(req, { action: 'PLATFORM_SETTINGS_UPDATED', targetType: 'system', targetId: String(settings._id), metadata: { fields: Object.keys(updates) } });
        res.json({ success: true, settings });
    } catch (err) { next(err); }
});

module.exports = router;
