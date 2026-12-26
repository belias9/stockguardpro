const SoftwareRelease = require('../models/SoftwareRelease');
const ReleaseAssignment = require('../models/ReleaseAssignment');
const Company = require('../models/company');

function cleanUrls(values) {
    return Object.fromEntries(Object.entries(values).map(([key, value]) => [key, String(value || '').trim()]));
}

async function createRelease(data, adminId) {
    const release = await SoftwareRelease.create({
        releaseId: String(data.releaseId).trim(),
        version: String(data.version).trim(),
        channel: data.channel || 'stable',
        packageName: String(data.packageName).trim(),
        packageUrl: String(data.packageUrl).trim(),
        manifestUrl: String(data.manifestUrl).trim(),
        signatureUrl: String(data.signatureUrl).trim(),
        packageSha256: String(data.packageSha256).trim().toLowerCase(),
        manifestSha256: String(data.manifestSha256 || '').trim().toLowerCase(),
        minimumNodeVersion: String(data.minimumNodeVersion || '22.3.0').trim(),
        databaseSchemaVersion: Number(data.databaseSchemaVersion || 0),
        releaseNotes: String(data.releaseNotes || '').trim(),
        createdBy: adminId
    });
    return release;
}

async function approveRelease(id, adminId) {
    const release = await SoftwareRelease.findOneAndUpdate({ _id: id, status: 'draft' }, { $set: { status: 'approved', approvedBy: adminId, approvedAt: new Date() } }, { new: true });
    if (!release) throw Object.assign(new Error('Draft release not found or already processed'), { status: 404 });
    return release;
}

async function assignRelease(id, companyIds, adminId, scheduledAt = null) {
    const release = await SoftwareRelease.findOne({ _id: id, status: 'approved' });
    if (!release) throw Object.assign(new Error('Only an approved release can be assigned'), { status: 409 });
    const ids = [...new Set((Array.isArray(companyIds) ? companyIds : []).map(String))];
    if (!ids.length) throw Object.assign(new Error('At least one company must be selected'), { status: 400 });
    const companies = await Company.find({ _id: { $in: ids }, isActive: true }).select('_id').lean();
    if (companies.length !== ids.length) throw Object.assign(new Error('One or more selected companies are invalid or inactive'), { status: 400 });
    const date = scheduledAt ? new Date(scheduledAt) : null;
    if (date && Number.isNaN(date.getTime())) throw Object.assign(new Error('Scheduled time is invalid'), { status: 400 });
    const status = date && date > new Date() ? 'scheduled' : 'pending';
    const rows = [];
    for (const company of companies) {
        rows.push(await ReleaseAssignment.findOneAndUpdate(
            { release: release._id, company: company._id },
            { $set: { status, scheduledAt: date, assignedBy: adminId, assignedAt: new Date(), lastError: '' }, $setOnInsert: { release: release._id, company: company._id } },
            { upsert: true, new: true, setDefaultsOnInsert: true }
        ));
    }
    return rows;
}

async function getAssignedRelease({ companyId, serverId }) {
    const now = new Date();
    const assignment = await ReleaseAssignment.findOne({
        company: companyId,
        status: { $in: ['pending', 'scheduled'] },
        $or: [{ scheduledAt: null }, { scheduledAt: { $lte: now } }]
    }).populate('release').sort({ createdAt: 1 });
    if (!assignment || !assignment.release || assignment.release.status !== 'approved') return null;
    assignment.lastCheckedAt = now;
    assignment.serverId = String(serverId || '');
    await assignment.save();
    return assignment;
}

async function reportAssignment({ companyId, serverId, releaseId, status, error, installedVersion, agentVersion }) {
    const allowed = ['downloading', 'installing', 'installed', 'failed', 'paused'];
    if (!allowed.includes(status)) throw Object.assign(new Error('Invalid update status'), { status: 400 });
    const assignment = await ReleaseAssignment.findOne({ _id: releaseId, company: companyId });
    if (!assignment) throw Object.assign(new Error('Update assignment not found'), { status: 404 });
    assignment.status = status;
    assignment.lastReportedAt = new Date();
    assignment.serverId = String(serverId || assignment.serverId || '');
    assignment.agentVersion = String(agentVersion || assignment.agentVersion || '').slice(0, 60);
    assignment.lastError = String(error || '').slice(0, 2000);
    if (status === 'installed') { assignment.installedVersion = String(installedVersion || '').slice(0, 60); assignment.installedAt = new Date(); }
    await assignment.save();
    return assignment;
}

module.exports = { createRelease, approveRelease, assignRelease, getAssignedRelease, reportAssignment, cleanUrls };
