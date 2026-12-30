const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const LocalServerActivation = require('../models/LocalServerActivation');
const Branch = require('../models/Branch');
const Company = require('../models/company');
const Subscription = require('../models/Subscription');
const syncService = require('./syncService');

const eligibleSubscription = ['trial', 'active', 'grace_period'];

function rawToken() { return `sgp_local_${crypto.randomBytes(32).toString('base64url')}`; }

async function requestActivation({ company, requestedBy, serverName, serverId, branchIds }) {
    if (!mongoose.isValidObjectId(company)) throw Object.assign(new Error('Invalid company'), { status: 400 });
    const normalizedServerId = String(serverId || '').trim();
    if (!normalizedServerId) throw Object.assign(new Error('A server ID is required'), { status: 400, code: 'INVALID_SERVER_ID' });
    const branches = [...new Set((branchIds || []).map(String))];
    if (!branches.length) throw Object.assign(new Error('Select at least one branch for the local server'), { status: 400 });
    const valid = await Branch.find({ _id: { $in: branches }, company, isActive: true }).select('_id').lean();
    if (valid.length !== branches.length) throw Object.assign(new Error('One or more requested branches are invalid'), { status: 400 });
    const existing = await LocalServerActivation.findOne({ company, serverId: normalizedServerId, status: 'pending' });
    if (existing) return existing;
    return LocalServerActivation.create({ company, requestedBy, serverName: String(serverName).trim(), serverId: normalizedServerId, requestedBranches: valid.map(row => row._id) });
}

async function issueActivation({ activationId, platformAdmin, serverId, branchIds, expiresInDays = 365, maxDevices = 10 }) {
    const activation = await LocalServerActivation.findById(activationId);
    if (!activation) throw Object.assign(new Error('Local-server activation request not found'), { status: 404 });
    const company = await Company.findById(activation.company).select('isActive name');
    if (!company || !company.isActive) throw Object.assign(new Error('Company is inactive'), { status: 409 });
    const subscription = await Subscription.findOne({ company: activation.company }).select('status expiresAt trialEndsAt').lean();
    if (!subscription || !eligibleSubscription.includes(subscription.status) || (subscription.expiresAt && subscription.expiresAt < new Date()) || (subscription.trialEndsAt && subscription.trialEndsAt < new Date())) {
        throw Object.assign(new Error('Company does not have an eligible subscription'), { status: 409 });
    }
    const requestedServerId = String(activation.serverId || '').trim();
    const confirmedServerId = String(serverId || '').trim();
    if (!requestedServerId || !confirmedServerId || confirmedServerId !== requestedServerId) {
        throw Object.assign(new Error('Invalid server ID. Enter the exact server ID from the company request.'), { status: 400, code: 'INVALID_SERVER_ID' });
    }
    const requested = [...new Set((branchIds?.length ? branchIds : activation.requestedBranches).map(String))];
    const valid = await Branch.find({ _id: { $in: requested }, company: activation.company, isActive: true }).select('_id').lean();
    if (!valid.length || valid.length !== requested.length) throw Object.assign(new Error('Allowed branch list is invalid'), { status: 400 });
    const token = rawToken();
    activation.serverId = requestedServerId;
    activation.allowedBranches = valid.map(row => row._id);
    activation.maxDevices = Math.min(10000, Math.max(1, Number(maxDevices) || 10));
    activation.tokenHash = await bcrypt.hash(token, 12);
    activation.tokenPrefix = token.slice(0, 18);
    activation.status = 'active'; activation.issuedBy = platformAdmin; activation.issuedAt = new Date();
    activation.expiresAt = new Date(Date.now() + Math.min(1095, Math.max(1, Number(expiresInDays) || 365)) * 86400000);
    await activation.save();
    return { activation, token };
}

async function validateLocalServer() {
    const serverId = String(process.env.LOCAL_SERVER_ID || '').trim();
    const companyId = String(process.env.LOCAL_COMPANY_ID || '').trim();
    const token = String(process.env.LOCAL_ACTIVATION_TOKEN || '').trim();
    if (!serverId || !companyId || !token) throw new Error('LOCAL_SERVER_ID, LOCAL_COMPANY_ID and LOCAL_ACTIVATION_TOKEN are required for local mode');
    const activation = await LocalServerActivation.findOne({ company: companyId, serverId, status: 'active' }).select('+tokenHash');
    if (activation && activation.expiresAt && activation.expiresAt > new Date() && await bcrypt.compare(token, activation.tokenHash)) {
        activation.lastValidatedAt = new Date(); await activation.save();
        process.env.LOCAL_ALLOWED_BRANCH_IDS = activation.allowedBranches.map(String).join(',');
        process.env.LOCAL_ACTIVATION_ID = String(activation._id);
        process.env.LOCAL_MAX_DEVICES = String(activation.maxDevices || 10);
        return activation;
    }

    // A fresh local database has no activation document yet. Validate the
    // token against the cloud record and use the returned branch allow-list.
    const cloudUrl = String(process.env.CLOUD_API_URL || '').trim().replace(/\/$/, '');
    const body = { company: companyId, serverId, token };
    if (cloudUrl) {
        try {
            const signature = syncService.signPayload(body, process.env.SYNC_SECRET);
            const response = await fetch(`${cloudUrl}/sync/activation`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-Sync-Signature': signature },
                body: JSON.stringify(body),
                signal: AbortSignal.timeout(10000)
            });
            if (response.ok) {
                const result = await response.json();
                const remote = result.activation || {};
                process.env.LOCAL_ALLOWED_BRANCH_IDS = (remote.allowedBranches || []).map(String).join(',');
                process.env.LOCAL_MAX_DEVICES = String(remote.maxDevices || 10);
                return remote;
            }
        } catch (_) { /* use the standard activation error below */ }
    }
    throw new Error('Local-server activation is invalid, expired, revoked or bound to another company/server');
}

module.exports = { requestActivation, issueActivation, validateLocalServer };
