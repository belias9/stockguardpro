const express = require('express');
const crypto = require('crypto');
const mongoose = require('mongoose');
const router = express.Router();
const LocalServerActivation = require('../../models/LocalServerActivation');
const releaseService = require('../../services/softwareReleaseService');

function signature(body, secret) { return crypto.createHmac('sha256', secret).update(JSON.stringify(body)).digest('hex'); }
async function authenticateAgent(req, res) {
    const company = String(req.headers['x-update-company'] || '').trim();
    const serverId = String(req.headers['x-update-node'] || '').trim();
    const supplied = String(req.headers['x-update-signature'] || '').trim();
    const secret = String(process.env.SYNC_SECRET || '').trim();
    if (process.env.APP_MODE !== 'cloud' || !mongoose.isValidObjectId(company) || !serverId || !supplied || secret.length < 32) return null;
    const expected = signature(req.body, secret);
    const a = Buffer.from(supplied); const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    return LocalServerActivation.findOne({ company, serverId, status: 'active', expiresAt: { $gt: new Date() } }).select('_id company allowedBranches').lean();
}

router.post('/check', async (req, res, next) => {
    try {
        const activation = await authenticateAgent(req, res);
        if (!activation) return res.status(403).json({ success: false, error: 'Update agent is not authorized' });
        const assignment = await releaseService.getAssignedRelease({ companyId: activation.company, serverId: req.headers['x-update-node'] });
        if (!assignment) return res.json({ success: true, update: null });
        const release = assignment.release;
        res.json({ success: true, update: { assignmentId: assignment._id, releaseId: release.releaseId, version: release.version, packageName: release.packageName, packageUrl: release.packageUrl, manifestUrl: release.manifestUrl, signatureUrl: release.signatureUrl, packageSha256: release.packageSha256, manifestSha256: release.manifestSha256, minimumNodeVersion: release.minimumNodeVersion, databaseSchemaVersion: release.databaseSchemaVersion, releaseNotes: release.releaseNotes } });
    } catch (error) { next(error); }
});

router.post('/heartbeat', async (req, res, next) => {
    try {
        const activation = await authenticateAgent(req, res);
        if (!activation) return res.status(403).json({ success: false, error: 'Update agent is not authorized' });
        await LocalServerActivation.updateOne({ _id: activation._id }, { $set: { lastHeartbeatAt: new Date(), installedVersion: String(req.body.installedVersion || '').slice(0, 60), agentVersion: String(req.body.agentVersion || '').slice(0, 60) } });
        res.json({ success: true, heartbeatAt: new Date().toISOString() });
    } catch (error) { next(error); }
});

router.post('/report', async (req, res, next) => {
    try {
        const activation = await authenticateAgent(req, res);
        if (!activation) return res.status(403).json({ success: false, error: 'Update agent is not authorized' });
        const assignment = await releaseService.reportAssignment({ companyId: activation.company, serverId: req.headers['x-update-node'], releaseId: req.body.assignmentId, status: req.body.status, error: req.body.error, installedVersion: req.body.installedVersion, agentVersion: req.body.agentVersion });
        res.json({ success: true, assignment: { id: assignment._id, status: assignment.status } });
    } catch (error) { if (error.status) return res.status(error.status).json({ success: false, error: error.message }); next(error); }
});

module.exports = router;
