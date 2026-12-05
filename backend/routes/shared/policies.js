const express = require('express');
const { body, validationResult } = require('express-validator');
const CompanyPolicy = require('../../models/CompanyPolicy');
const { protect, authorize } = require('../../middleware/auth');
const auditHelper = require('../../utils/auditHelper');
const multer = require('multer');
const webauthn = require('@simplewebauthn/server');

const router = express.Router();
router.use(protect);
const webauthnConfig = req => {
    const origin = process.env.WEBAUTHN_ORIGIN || (process.env.NODE_ENV === 'production' ? process.env.CLIENT_URL : (req.get('origin') || process.env.CLIENT_URL));
    if (!origin) throw { status: 503, message: 'Configure WEBAUTHN_ORIGIN before passkey acknowledgment' };
    const parsed = new URL(origin);
    if (process.env.NODE_ENV === 'production' && parsed.protocol !== 'https:') throw { status: 503, message: 'Passkeys require HTTPS in production' };
    return { origin: parsed.origin, rpID: process.env.WEBAUTHN_RP_ID || parsed.hostname };
};
const validDocumentUrl = value => !value || /^https:\/\//i.test(value) || /^\/uploads\/[A-Za-z0-9_./-]+$/.test(value);
const documentUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } }).single('file');

router.get('/', async (req, res, next) => {
    try {
        const policies = await CompanyPolicy.find({ company: req.user.company, active: true, ...(req.branch ? { $or: [{ branch: null }, { branch: req.branch }] } : {}) }).select('-acknowledgments.ipAddress -acknowledgments.userAgent');
        const result = policies.map(p => {
            const acknowledged = p.acknowledgments.some(a => String(a.employee) === String(req.user._id) && a.version === p.version);
            const item = p.toObject();
            delete item.acknowledgments;
            return { ...item, hasFile: !!p.fileName, acknowledged };
        });
        res.json({ success: true, policies: result });
    } catch (err) { next(err); }
});

router.post('/upload', authorize('employer'), (req, res, next) => documentUpload(req,res,err=>err?res.status(400).json({success:false,error:'Document upload failed or exceeded 5 MB'}):next()), async (req, res, next) => {
    try {
        const { title, body, kind = 'certificate', requiresAcknowledgment } = req.body;
        if (!title || String(title).length > 160 || !['policy','regulation','certificate'].includes(kind) || !req.file) return res.status(400).json({ success: false, error: 'Provide a title, supported type, and a PDF/JPEG/PNG file' });
        const f=req.file; const signature=f.buffer.subarray(0,8);
        const valid=(f.mimetype==='application/pdf'&&f.originalname.toLowerCase().endsWith('.pdf')&&signature.subarray(0,5).toString()==='%PDF-') || (f.mimetype==='image/png'&&signature.toString('hex')==='89504e470d0a1a0a') || (f.mimetype==='image/jpeg'&&signature[0]===0xff&&signature[1]===0xd8&&signature[2]===0xff);
        if (!valid) return res.status(400).json({ success: false, error: 'File content does not match an allowed PDF, JPEG, or PNG type' });
        const policy=await CompanyPolicy.create({ company:req.user.company,branch:req.branch || null,title:String(title).trim(),body:String(body||'Uploaded company document').slice(0,20000),kind,fileName:String(f.originalname).replace(/[\\/\r\n]/g,'_').slice(0,180),contentType:f.mimetype,fileData:f.buffer,requiresAcknowledgment:requiresAcknowledgment==='true',createdBy:req.user._id });
        await auditHelper.log(req,{action:'COMPANY_DOCUMENT_UPLOADED',entityType:'CompanyPolicy',entityId:policy._id,entityName:policy.title});
        res.status(201).json({success:true,policy:{id:policy._id,title:policy.title,kind:policy.kind,fileName:policy.fileName}});
    } catch(err){next(err);}
});

router.get('/:id/file', async (req,res,next)=>{
    try {
        const policy=await CompanyPolicy.findOne({_id:req.params.id,company:req.user.company,active:true,...(req.branch ? { $or: [{ branch: null }, { branch: req.branch }] } : {})}).select('+fileData fileName contentType');
        if(!policy?.fileData)return res.status(404).json({success:false,error:'Document file not found'});
        const filename=policy.fileName.replace(/[^A-Za-z0-9._-]/g,'_');
        res.set('Content-Type',policy.contentType).set('Content-Disposition',`attachment; filename="${filename}"`).set('X-Content-Type-Options','nosniff').send(policy.fileData);
    }catch(err){next(err);}
});

router.post('/', authorize('employer'), [body('title').trim().isLength({ min: 2, max: 160 }), body('body').trim().isLength({ min: 10, max: 20000 }), body('kind').optional().isIn(['policy', 'regulation', 'certificate'])], async (req, res, next) => {
    const errors = validationResult(req); if (!errors.isEmpty()) return res.status(400).json({ success: false, error: 'Enter a title and document text.' });
    try {
        if (!validDocumentUrl(req.body.documentUrl)) return res.status(400).json({ success: false, error: 'Document URL must use HTTPS or an application upload path.' });
        const policy = await CompanyPolicy.create({ company: req.user.company, branch: req.branch || null, title: req.body.title, body: req.body.body, kind: req.body.kind || 'policy', documentUrl: String(req.body.documentUrl || '').slice(0, 1200), requiresAcknowledgment: req.body.requiresAcknowledgment !== false, createdBy: req.user._id });
        await auditHelper.log(req, { action: 'POLICY_CREATED', entityType: 'CompanyPolicy', entityId: policy._id, entityName: policy.title });
        res.status(201).json({ success: true, policy });
    } catch (err) { next(err); }
});

router.post('/:id/acknowledge/passkey/options', async (req, res, next) => {
    try {
        if (req.user.role !== 'employee') return res.status(403).json({ success: false, error: 'Employee account required' });
        const policy = await CompanyPolicy.findOne({ _id: req.params.id, company: req.user.company, active: true });
        if (!policy || !policy.requiresAcknowledgment) return res.status(404).json({ success: false, error: 'Acknowledgment-required policy not found' });
        if (policy.acknowledgments.some(a => String(a.employee) === String(req.user._id) && a.version === policy.version)) return res.status(409).json({ success: false, error: 'This version is already acknowledged' });
        const User = require('../../models/User');
        const user = await User.findOne({ _id: req.user._id, company: req.user.company, isActive: true }).select('+passkeyChallenge +passkeyChallengePurpose +passkeyChallengeContext +passkeyChallengeExpiresAt passkeys');
        if (!user?.passkeys?.length) return res.status(428).json({ success: false, error: 'Enroll a device passkey from Attendance first' });
        const rpID = webauthnConfig(req).rpID;
        const options = await webauthn.generateAuthenticationOptions({ rpID, userVerification: 'required', allowCredentials: user.passkeys.map(k => ({ id: k.credentialId, transports: k.transports })) });
        user.passkeyChallenge = options.challenge; user.passkeyChallengePurpose = 'policy_ack'; user.passkeyChallengeContext = `${policy.id}:${policy.version}`; user.passkeyChallengeExpiresAt = new Date(Date.now() + 5 * 60 * 1000); await user.save();
        res.json({ success: true, options });
    } catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.post('/:id/acknowledge/passkey/verify', async (req, res, next) => {
    try {
        if (req.user.role !== 'employee') return res.status(403).json({ success: false, error: 'Employee account required' });
        const User = require('../../models/User');
        const user = await User.findOne({ _id: req.user._id, company: req.user.company, isActive: true }).select('+passkeyChallenge +passkeyChallengePurpose +passkeyChallengeContext +passkeyChallengeExpiresAt +passkeys.publicKey');
        const policy = await CompanyPolicy.findOne({ _id: req.params.id, company: req.user.company, active: true });
        if (!policy || !policy.requiresAcknowledgment) return res.status(404).json({ success: false, error: 'Acknowledgment-required policy not found' });
        const context = `${policy.id}:${policy.version}`;
        if (!user?.passkeyChallenge || user.passkeyChallengePurpose !== 'policy_ack' || user.passkeyChallengeContext !== context || user.passkeyChallengeExpiresAt < new Date()) return res.status(400).json({ success: false, error: 'Passkey verification expired or policy changed; start again' });
        const { origin, rpID } = webauthnConfig(req);
        const id = req.body.id || req.body.rawId;
        const passkey = user.passkeys.find(k => k.credentialId === id);
        if (!passkey) return res.status(401).json({ success: false, error: 'Passkey is not registered to this account' });
        const verification = await webauthn.verifyAuthenticationResponse({ response: req.body, expectedChallenge: user.passkeyChallenge, expectedOrigin: origin, expectedRPID: rpID, credential: { id: passkey.credentialId, publicKey: Buffer.from(passkey.publicKey, 'base64url'), counter: passkey.counter, transports: passkey.transports }, requireUserVerification: true });
        if (!verification.verified || !verification.authenticationInfo.userVerified) return res.status(401).json({ success: false, error: 'Passkey verification failed' });
        passkey.counter = verification.authenticationInfo.newCounter; passkey.lastUsedAt = new Date();
        user.passkeyChallenge = undefined; user.passkeyChallengePurpose = null; user.passkeyChallengeContext = null; user.passkeyChallengeExpiresAt = null; await user.save();
        if (!policy.acknowledgments.some(a => String(a.employee) === String(user._id) && a.version === policy.version)) policy.acknowledgments.push({ employee: user._id, version: policy.version, ipAddress: req.ip, userAgent: String(req.get('user-agent') || '').slice(0, 300), method: 'passkey', credentialId: passkey.credentialId });
        await policy.save();
        await auditHelper.log(req, { action: 'POLICY_ACKNOWLEDGED_PASSKEY', entityType: 'CompanyPolicy', entityId: policy._id, entityName: policy.title });
        res.json({ success: true, acknowledged: true, acknowledgedAt: policy.acknowledgments[policy.acknowledgments.length - 1].acknowledgedAt, note: 'Recorded after device passkey user verification. The biometric stays on your device; this is an electronic acknowledgment, not a certified legal signature.' });
    } catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.post('/:id/acknowledge', async (req, res, next) => {
    try {
        const policy = await CompanyPolicy.findOne({ _id: req.params.id, company: req.user.company, active: true });
        if (!policy) return res.status(404).json({ success: false, error: 'Policy not found' });
        if (!policy.requiresAcknowledgment) return res.status(400).json({ success: false, error: 'Acknowledgment is not required' });
        const exists = policy.acknowledgments.some(a => String(a.employee) === String(req.user._id) && a.version === policy.version);
        if (!exists) policy.acknowledgments.push({ employee: req.user._id, version: policy.version, ipAddress: req.ip, userAgent: String(req.get('user-agent') || '').slice(0, 300) });
        await policy.save();
        await auditHelper.log(req, { action: 'POLICY_ACKNOWLEDGED', entityType: 'CompanyPolicy', entityId: policy._id, entityName: policy.title });
        res.json({ success: true, acknowledged: true, acknowledgedAt: policy.acknowledgments[policy.acknowledgments.length - 1].acknowledgedAt, note: 'Recorded as an authenticated electronic acknowledgment. A device passkey is optional and is not required to access the employee workflow.' });
    } catch (err) { next(err); }
});

router.put('/:id', authorize('employer'), async (req, res, next) => {
    try {
        const policy = await CompanyPolicy.findOne({ _id: req.params.id, company: req.user.company, active: true });
        if (!policy) return res.status(404).json({ success: false, error: 'Document not found' });
        if (req.body.title !== undefined) policy.title = String(req.body.title).slice(0, 160);
        if (req.body.body !== undefined && req.body.body !== policy.body) { policy.body = String(req.body.body).slice(0, 20000); policy.version += 1; }
        if (req.body.documentUrl !== undefined && !validDocumentUrl(req.body.documentUrl)) return res.status(400).json({ success: false, error: 'Document URL must use HTTPS or an application upload path.' });
        if (req.body.documentUrl !== undefined) policy.documentUrl = String(req.body.documentUrl).slice(0, 1200);
        if (req.body.active === false) policy.active = false;
        await policy.save();
        await auditHelper.log(req, { action: 'POLICY_UPDATED', entityType: 'CompanyPolicy', entityId: policy._id, entityName: policy.title });
        res.json({ success: true, policy });
    } catch (err) { next(err); }
});

module.exports = router;
