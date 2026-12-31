/**
 * Sync Routes
 * Cloud endpoint receives local pushes.
 * Local endpoint exposes queue status.
 */
const express = require('express');
const router = express.Router();
const { protect } = require('../../middleware/auth');
const syncService = require('../../services/syncService');
const SyncQueue = require('../../models/SyncQueue');
const SyncChange = require('../../models/SyncChange');
const logger = require('../../utils/logger');
const mongoose = require('mongoose');
const crypto = require('crypto');
const LocalServerActivation = require('../../models/LocalServerActivation');

async function validateSyncNode(company, nodeId, branch) {
    if (!nodeId) return false;
    const activation = await LocalServerActivation.findOne({ company, serverId: String(nodeId), status: 'active', expiresAt: { $gt: new Date() } }).select('allowedBranches').lean();
    if (!activation) return false;
    return !branch || (activation.allowedBranches || []).some(item => String(item) === String(branch));
}

function conflictResponse(res, error, serverRecord) {
    return res.status(409).json({ success: false, error, serverRecord });
}

// Cloud activation bootstrap for first startup with an empty local database.
router.post('/activation', async (req, res, next) => {
    try {
        if (process.env.APP_MODE !== 'cloud') return res.status(404).json({ success: false, error: 'Activation bootstrap is available only on the cloud server' });
        const signature = req.headers['x-sync-signature'];
        const syncSecret = process.env.SYNC_SECRET;
        if (!signature || !syncSecret || syncSecret.length < 32) return res.status(401).json({ success: false, error: 'Sync authentication is not configured' });
        const expected = syncService.signPayload(req.body, syncSecret);
        const supplied = Buffer.from(String(signature));
        const expectedBytes = Buffer.from(expected);
        if (supplied.length !== expectedBytes.length || !crypto.timingSafeEqual(supplied, expectedBytes)) return res.status(401).json({ success: false, error: 'Invalid signature' });
        const { company, serverId, token } = req.body || {};
        if (!mongoose.Types.ObjectId.isValid(company) || !String(serverId || '').trim() || !String(token || '').trim()) return res.status(400).json({ success: false, error: 'Valid company, server ID and activation token are required' });
        const activation = await LocalServerActivation.findOne({ company, serverId: String(serverId).trim(), status: 'active', expiresAt: { $gt: new Date() } }).select('+tokenHash allowedBranches maxDevices expiresAt').lean();
        if (!activation || !(await require('bcryptjs').compare(String(token).trim(), activation.tokenHash))) return res.status(403).json({ success: false, error: 'Local-server activation is invalid, expired, revoked or bound to another company/server' });
        res.json({ success: true, activation: { allowedBranches: (activation.allowedBranches || []).map(String), maxDevices: activation.maxDevices || 10, expiresAt: activation.expiresAt } });
    } catch (err) { next(err); }
});

// Signed platform-control snapshot for an authorized local server.
router.post('/platform-config', async (req, res, next) => {
    try {
        if (process.env.APP_MODE !== 'cloud') return res.status(404).json({ success: false, error: 'Platform configuration is available only on the cloud server' });
        const signature = req.headers['x-sync-signature']; const secret = process.env.SYNC_SECRET;
        if (!signature || !secret || secret.length < 32) return res.status(401).json({ success: false, error: 'Sync authentication is not configured' });
        const expected = syncService.signPayload(req.body, secret); const supplied = Buffer.from(String(signature)); const expectedBytes = Buffer.from(expected);
        if (supplied.length !== expectedBytes.length || !crypto.timingSafeEqual(supplied, expectedBytes)) return res.status(401).json({ success: false, error: 'Invalid signature' });
        const { company, serverId } = req.body || {};
        const activation = await LocalServerActivation.findOne({ company, serverId: String(serverId || ''), status: 'active', expiresAt: { $gt: new Date() } }).lean();
        if (!activation) return res.status(403).json({ success: false, error: 'Local-server activation is not authorized' });
        const Subscription = require('../../models/Subscription'); const SubscriptionPlan = require('../../models/SubscriptionPlan'); const User = require('../../models/User');
        const [plans, subscription, users] = await Promise.all([SubscriptionPlan.find({}).lean(), Subscription.findOne({ company }).populate('plan').lean(), User.find({ company }).select('+password').select('company branch managedBranches assignedWarehouses firstName lastName email phone preferredLanguage password role roles activeRoles delegatedPermissions employerPermissions employeeId isMainStock isActive accountClosed closedAt closedReason lastLogin emailVerified').lean()]);
        await LocalServerActivation.updateOne({ _id: activation._id }, { $set: { lastHeartbeatAt: new Date() } });
        res.json({ success: true, heartbeatAt: new Date().toISOString(), plans, users, subscription: subscription ? { billingCycle: subscription.billingCycle, currency: subscription.currency, status: subscription.status, trialStartedAt: subscription.trialStartedAt, trialEndsAt: subscription.trialEndsAt, startedAt: subscription.startedAt, expiresAt: subscription.expiresAt, gracePeriodDays: subscription.gracePeriodDays, accessPolicy: subscription.accessPolicy, plan: subscription.plan ? { key: subscription.plan.key } : null } : null });
    } catch (err) { next(err); }
});

// POST /api/sync/device-presence — mirror local LAN clients to the cloud
router.post('/device-presence', async (req, res, next) => {
    try {
        if (process.env.APP_MODE !== 'cloud') return res.status(404).json({ success: false, error: 'Device presence is available only on the cloud server' });
        const signature = req.headers['x-sync-signature'];
        const syncSecret = process.env.SYNC_SECRET;
        if (!signature || !syncSecret || syncSecret.length < 32) return res.status(401).json({ success: false, error: 'Sync authentication is not configured' });
        const expected = syncService.signPayload(req.body, syncSecret);
        const supplied = Buffer.from(String(signature));
        const expectedBytes = Buffer.from(expected);
        if (supplied.length !== expectedBytes.length || !crypto.timingSafeEqual(supplied, expectedBytes)) return res.status(401).json({ success: false, error: 'Invalid signature' });
        const { company, serverId, activationId, devices } = req.body || {};
        if (!mongoose.Types.ObjectId.isValid(company) || !serverId || !mongoose.Types.ObjectId.isValid(activationId) || !Array.isArray(devices)) return res.status(400).json({ success: false, error: 'Invalid device presence payload' });
        const activation = await LocalServerActivation.findOne({ _id: activationId, company, serverId: String(serverId), status: 'active', expiresAt: { $gt: new Date() } }).lean();
        if (!activation) return res.status(403).json({ success: false, error: 'Local-server activation is not authorized' });
        await LocalServerActivation.updateOne({ _id: activation._id }, { $set: { lastHeartbeatAt: new Date() } });
        const LocalServerDevice = require('../../models/LocalServerDevice');
        for (const item of devices.slice(0, 10000)) {
            if (!String(item.deviceId || '').trim()) continue;
            await LocalServerDevice.findOneAndUpdate({ activation: activation._id, deviceId: String(item.deviceId).trim() }, { $set: { company, firstSeenAt: item.firstSeenAt || new Date(), lastSeenAt: item.lastSeenAt || new Date(), lastSeenIp: String(item.lastSeenIp || '').slice(0, 100), userAgent: String(item.userAgent || '').slice(0, 500), lastUser: mongoose.Types.ObjectId.isValid(item.lastUser) ? item.lastUser : null }, $setOnInsert: { blocked: false } }, { upsert: true, new: true });
        }
        const blockedDeviceIds = await LocalServerDevice.find({ activation: activation._id, blocked: true }).distinct('deviceId');
        res.json({ success: true, blockedDeviceIds });
    } catch (err) { next(err); }
});

router.post('/user-push', async (req, res, next) => {
    try {
        if (process.env.APP_MODE !== 'cloud') return res.status(404).json({ success: false, error: 'User push is available only on the cloud server' });
        const signature = req.headers['x-sync-signature']; const secret = process.env.SYNC_SECRET;
        if (!signature || !secret || secret.length < 32) return res.status(401).json({ success: false, error: 'Sync authentication is not configured' });
        const expected = syncService.signPayload(req.body, secret); const supplied = Buffer.from(String(signature)); const expectedBytes = Buffer.from(expected);
        if (supplied.length !== expectedBytes.length || !crypto.timingSafeEqual(supplied, expectedBytes)) return res.status(401).json({ success: false, error: 'Invalid signature' });
        const { company, serverId, users = [] } = req.body || {}; const activation = await LocalServerActivation.findOne({ company, serverId: String(serverId || ''), status: 'active', expiresAt: { $gt: new Date() } }).lean();
        if (!activation) return res.status(403).json({ success: false, error: 'Local-server activation is not authorized' });
        const User = require('../../models/User'); const mappings = [];
        const nextEmployeeId = async () => { for (let number = 1; number <= 999999; number++) { const id = `EMP-${String(number).padStart(4, '0')}`; if (!await User.exists({ company, role: 'employee', employeeId: id })) return id; } throw new Error('No employee IDs are available'); };
        for (const item of users.slice(0, 1000)) {
            if (!mongoose.Types.ObjectId.isValid(item._id) || !item.password || !item.email) continue;
            let existing = await User.findOne({ _id: item._id, company }).select('_id employeeId email').lean();
            if (!existing) existing = await User.findOne({ company, email: String(item.email).toLowerCase() }).select('_id employeeId email').lean();
            let requestedId = item.employeeId ? String(item.employeeId).trim().toUpperCase() : null;
            const employeeConflict = requestedId && item.role === 'employee' ? await User.findOne({ company, role: 'employee', employeeId: requestedId }).select('_id email').lean() : null;
            if (!existing && employeeConflict && String(employeeConflict._id) !== String(item._id) && String(employeeConflict.email).toLowerCase() !== String(item.email).toLowerCase()) { const allocated = await nextEmployeeId(); mappings.push({ localId: String(item._id), employeeId: allocated }); requestedId = allocated; }
            if (existing && requestedId && existing.employeeId !== requestedId && item.role === 'employee') requestedId = existing.employeeId;
            const filter = existing ? { _id: existing._id } : { _id: item._id };
            await User.findOneAndUpdate(filter, { $set: { company, branch: item.branch || null, managedBranches: item.managedBranches || [], assignedWarehouses: item.assignedWarehouses || [], firstName: item.firstName, lastName: item.lastName, email: String(item.email).toLowerCase(), phone: item.phone, preferredLanguage: item.preferredLanguage || 'en', password: item.password, role: item.role, roles: item.roles || [], activeRoles: item.activeRoles || [], delegatedPermissions: item.delegatedPermissions || [], employerPermissions: item.employerPermissions || [], employeeId: requestedId, isMainStock: Boolean(item.isMainStock), isActive: item.isActive !== false, accountClosed: Boolean(item.accountClosed), closedAt: item.closedAt || null, closedReason: item.closedReason || null, emailVerified: item.emailVerified !== false, syncOrigin: 'local', syncLastPushedAt: new Date() } }, { upsert: true, new: true, setDefaultsOnInsert: true });
        }
        await LocalServerActivation.updateOne({ _id: activation._id }, { $set: { lastHeartbeatAt: new Date() } });
        res.json({ success: true, mappings });
    } catch (err) { next(err); }
});

// ============================================================
// POST /api/sync/receive — CLOUD endpoint
// Called by local server when online
// ============================================================
router.post('/receive', async (req, res, next) => {
    try {
        if (process.env.APP_MODE !== 'cloud') return res.status(404).json({ success: false, error: 'Sync receive is available only on the cloud server' });
        const signature = req.headers['x-sync-signature'];
        const company = req.headers['x-sync-company'];
        const branch = req.headers['x-sync-branch'];
        const node = req.headers['x-sync-node'];

        if (!signature || !company || !branch || !node) {
            return res.status(400).json({ success: false, error: 'Missing sync headers' });
        }

        // Verify signature with constant-time comparison.
        const syncSecret = process.env.SYNC_SECRET;
        if (!syncSecret || syncSecret.length < 32) return res.status(503).json({ success: false, error: 'Sync signing secret is not configured securely' });
        const expected = syncService.signPayload(req.body, syncSecret);
        const supplied = Buffer.from(String(signature));
        const expectedBytes = Buffer.from(expected);
        if (supplied.length !== expectedBytes.length || !crypto.timingSafeEqual(supplied, expectedBytes)) {
            logger.warn('[Sync] Invalid signature');
            return res.status(401).json({ success: false, error: 'Invalid signature' });
        }
        if (!await validateSyncNode(company, node, branch)) return res.status(403).json({ success: false, error: 'Sync node is not authorized for this company or branch' });

        const { action, entityType, entityId, payload, localId } = req.body;

        if (!['CREATE', 'UPDATE', 'DELETE'].includes(action) || !entityType || !mongoose.Types.ObjectId.isValid(entityId) || !mongoose.Types.ObjectId.isValid(company) || !mongoose.Types.ObjectId.isValid(branch) || !/^[a-zA-Z0-9-]{12,100}$/.test(String(localId || '')) || !payload || typeof payload !== 'object' || Array.isArray(payload)) {
            return res.status(400).json({ success: false, error: 'Missing required fields' });
        }

        const payloadCompany = payload.company && String(payload.company._id || payload.company);
        const payloadBranch = payload.branch && String(payload.branch._id || payload.branch);
        const payloadSourceBranch = payload.sourceBranch && String(payload.sourceBranch._id || payload.sourceBranch);
        if (payloadCompany && payloadCompany !== String(company)) return res.status(400).json({ success: false, error: 'Payload company does not match signed company' });
        if (payloadBranch && payloadBranch !== String(branch) && payloadSourceBranch !== String(branch)) return res.status(400).json({ success: false, error: 'Payload branch does not match signed branch' });

        // Idempotency: check if already received
        const existing = await SyncQueue.findOne({ localId });
        if (existing && existing.status === 'synced') {
            return res.status(200).json({ success: true, serverId: existing.serverId, duplicate: true });
        }

        // Apply to the model
        const modelMap = {
            Inventory: require('../../models/Inventory'),
            Receipt: require('../../models/Receipt'),
            Withdrawal: require('../../models/Withdrawal'),
            Attendance: require('../../models/Attendance'),
            Salary: require('../../models/Salary'),
            PreRecord: require('../../models/PreRecord'),
            Customer: require('../../models/Customer'),
            CustomerOrder: require('../../models/CustomerOrder'),
            CashierSession: require('../../models/CashierSession'),
            InventoryAudit: require('../../models/InventoryAudit'),
            AccountingEntry: require('../../models/AccountingEntry'),
            JournalEntry: require('../../models/JournalEntry')
        };

        const Model = modelMap[entityType];
        if (!Model) {
            return res.status(400).json({ success: false, error: `Unknown entity: ${entityType}` });
        }

        const tenantQuery = { _id: entityId, company };
        if (Model.schema.path('branch')) tenantQuery.branch = branch;
        else if (entityType === 'Withdrawal') tenantQuery.$or = [{ sourceBranch: branch }, { destinationBranch: branch }];
        let serverId = entityId;

        if (action === 'CREATE') {
            const alreadyThere = await Model.findOne(tenantQuery).select('_id');
            if (!alreadyThere) {
                const safePayload = { ...payload, company };
                if (Model.schema.path('branch')) safePayload.branch = branch;
                if (entityType === 'JournalEntry') {
                    const ledgerService = require('../../services/ledgerService');
                    const accounts = await ledgerService.ensureDefaultAccounts(company);
                    const byCode = new Map(accounts.map(account => [account.code, account]));
                    safePayload.lines = (payload.lines || []).map(line => {
                        const account = byCode.get(String(line.accountCode || '').toUpperCase());
                        if (!account) throw Object.assign(new Error(`Cloud chart of accounts is missing ${line.accountCode}`), { status: 409 });
                        return { ...line, account: account._id, accountCode: account.code, accountName: account.name };
                    });
                }
                const doc = new Model(safePayload);
                doc.$locals.syncInbound = true;
                await doc.save({ syncInbound: true });
                serverId = doc._id;
            } else serverId = alreadyThere._id;
        } else if (action === 'UPDATE') {
            const doc = await Model.findOne(tenantQuery).lean();
            if (!doc) return conflictResponse(res, 'Target record is missing or outside the signed tenant/branch scope', null);
            const localRevision = Number(payload.syncRevision ?? payload.$set?.syncRevision);
            if (Number.isInteger(localRevision) && localRevision > 0 && (doc.syncRevision || 0) !== localRevision - 1) {
                return conflictResponse(res, 'Cloud record changed after this local update; manual conflict review is required', doc);
            }
            const updatePayload = payload.$set || Object.keys(payload).some(key => key.startsWith('$')) ? structuredClone(payload) : { $set: structuredClone(payload) };
            if (entityType === 'JournalEntry' && updatePayload.$set?.lines) {
                const accounts = await require('../../services/ledgerService').ensureDefaultAccounts(company);
                const byCode = new Map(accounts.map(account => [account.code, account]));
                updatePayload.$set.lines = updatePayload.$set.lines.map(line => {
                    const account = byCode.get(String(line.accountCode || '').toUpperCase());
                    if (!account) throw Object.assign(new Error(`Cloud chart of accounts is missing ${line.accountCode}`), { status: 409 });
                    return { ...line, account: account._id, accountCode: account.code, accountName: account.name };
                });
            }
            for (const key of ['_id', 'company', 'branch', 'sourceBranch', 'destinationBranch']) {
                if (updatePayload.$set) delete updatePayload.$set[key];
                else delete updatePayload[key];
            }
            const updated = await Model.findOneAndUpdate(tenantQuery, updatePayload, { new: true, runValidators: true, syncInbound: true });
            if (!updated) return conflictResponse(res, 'Record changed while synchronization was running', null);
            if (entityType === 'AccountingEntry' && updated.status === 'approved') await require('../../services/ledgerService').postAccountingEntry(updated, updated.approvedBy || updated.createdBy);
            if (entityType === 'Receipt' && updated.paymentStatus === 'confirmed') await require('../../services/ledgerService').postReceipt(updated);
        } else if (action === 'DELETE') {
            const current = await Model.findOne(tenantQuery).lean();
            if (!current) return conflictResponse(res, 'Target record is missing or outside the signed tenant/branch scope', null);
            const localRevision = Number(payload.syncRevision ?? payload.$set?.syncRevision);
            if (Number.isInteger(localRevision) && localRevision > 0 && (current.syncRevision || 0) !== localRevision - 1) {
                return conflictResponse(res, 'Cloud record changed after this local deletion; manual conflict review is required', current);
            }
            const deleted = await Model.findOneAndUpdate(tenantQuery, { $set: { isActive: false, syncRevision: localRevision || (current.syncRevision || 0) + 1 } }, { new: true, syncInbound: true });
            if (!deleted) return conflictResponse(res, 'Target record is missing or outside the signed tenant/branch scope', null);
        }

        if (entityType === 'AccountingEntry' && action === 'CREATE') {
            const accountingEntry = await require('../../models/AccountingEntry').findById(serverId);
            if (accountingEntry?.status === 'approved') await require('../../services/ledgerService').postAccountingEntry(accountingEntry, accountingEntry.approvedBy || accountingEntry.createdBy);
        }
        if (entityType === 'Receipt' && action === 'CREATE') {
            const receipt = await require('../../models/Receipt').findById(serverId);
            if (receipt?.paymentStatus === 'confirmed') await require('../../services/ledgerService').postReceipt(receipt);
        }

        // Persist idempotency after applying; CREATE itself uses the original
        // document id so a retry cannot create a second business record.
        await SyncQueue.findOneAndUpdate({ localId }, { $set: { company, branch, action, entityType, entityId, payload, status: 'synced', syncedAt: new Date(), serverId, error: '' }, $setOnInsert: { localId } }, { upsert: true, new: true, runValidators: true });

        await syncService.recordCloudChange({ company, branch, action, entityType, entityId, payload, operationId: localId, sourceNodeId: req.headers['x-sync-node'] || 'local' });

        res.json({ success: true, serverId });
    } catch (err) {
        if (err.code === 11000) return res.status(200).json({ success: true, duplicate: true });
        if (err.status === 409) return res.status(409).json({ success: false, error: err.message });
        logger.error('[Sync] Receive error:', err.message);
        next(err);
    }
});

// ============================================================
// POST /api/sync/pull — CLOUD change feed for an authenticated local node
// ============================================================
router.post('/pull', async (req, res, next) => {
    try {
        if (process.env.APP_MODE !== 'cloud') return res.status(404).json({ success: false, error: 'Sync pull is available only on the cloud server' });
        const signature = req.headers['x-sync-signature'];
        const syncSecret = process.env.SYNC_SECRET;
        if (!signature || !syncSecret || syncSecret.length < 32) return res.status(401).json({ success: false, error: 'Sync authentication is not configured' });
        const expected = syncService.signPayload(req.body, syncSecret);
        const supplied = Buffer.from(String(signature));
        const expectedBytes = Buffer.from(expected);
        if (supplied.length !== expectedBytes.length || !crypto.timingSafeEqual(supplied, expectedBytes)) return res.status(401).json({ success: false, error: 'Invalid signature' });

        const { company, branch, branches = [], cursor = 0, limit = 100, nodeId } = req.body || {};
        if (!mongoose.Types.ObjectId.isValid(company) || !nodeId || String(nodeId).length > 160) return res.status(400).json({ success: false, error: 'Valid company and nodeId are required' });
        if (!await validateSyncNode(company, nodeId, branch || null)) return res.status(403).json({ success: false, error: 'Sync node is not authorized for this company or branch' });
        const activation = await LocalServerActivation.findOne({ company, serverId: String(nodeId), status: 'active', expiresAt: { $gt: new Date() } }).select('allowedBranches').lean();
        const allowed = new Set((activation?.allowedBranches || []).map(item => String(item)));
        const requestedBranches = [...new Set([...(Array.isArray(branches) ? branches : []), ...(branch ? [branch] : [])].filter(item => mongoose.Types.ObjectId.isValid(item)))];
        if (requestedBranches.some(item => !allowed.has(String(item)))) return res.status(403).json({ success: false, error: 'Requested sync branch is not authorized' });
        const query = { company, sequence: { $gt: Math.max(0, Number(cursor) || 0) } };
        if (requestedBranches.length) query.$or = [{ branch: null }, { branch: { $in: requestedBranches } }];
        const changes = await SyncChange.find(query).sort({ sequence: 1 }).limit(Math.min(500, Math.max(1, Number(limit) || 100))).lean();
        const nextCursor = changes.length ? changes[changes.length - 1].sequence : Math.max(0, Number(cursor) || 0);
        res.json({ success: true, changes, nextCursor, nodeId });
    } catch (err) { next(err); }
});

// ============================================================
// GET /api/sync/status — LOCAL endpoint
// Shows queue status for the branch
// ============================================================
router.get('/status', protect, async (req, res, next) => {
    try {
        const branchId = req.user.role === 'employer' ? req.branch : req.user.branch;
        const stats = await syncService.getQueueStats({ company: req.user.company, branch: branchId });
        const online = await syncService.isOnline();

        res.json({
            success: true,
            online,
            mode: process.env.APP_MODE || 'cloud',
            stats
        });
    } catch (err) { next(err); }
});

// ============================================================
// POST /api/sync/flush — LOCAL endpoint
// Manually trigger sync
// ============================================================
router.post('/flush', protect, async (req, res, next) => {
    try {
        if (req.user.role !== 'employer' && !req.user.activeRoles?.includes('manager')) {
            return res.status(403).json({ success: false, error: 'Only manager/employer' });
        }
        const branchId = req.user.role === 'employer' ? req.branch : req.user.branch;
        const result = await syncService.flushQueue({ company: req.user.company, branch: branchId });
        res.json({ success: true, ...result });
    } catch (err) { next(err); }
});

// ============================================================
// POST /api/sync/retry — Retry failed items
// ============================================================
router.post('/retry', protect, async (req, res, next) => {
    try {
        if (req.user.role !== 'employer' && !req.user.activeRoles?.includes('manager')) {
            return res.status(403).json({ success: false, error: 'Only manager/employer' });
        }
        const branchId = req.user.role === 'employer' ? req.branch : req.user.branch;
        const result = await syncService.retryFailed({ company: req.user.company, branch: branchId });
        res.json({ success: true, ...result });
    } catch (err) { next(err); }
});

// ============================================================
// GET /api/sync/queue — View pending items
// ============================================================
router.get('/queue', protect, async (req, res, next) => {
    try {
        if (req.user.role !== 'employer' && !req.user.activeRoles?.includes('manager')) {
            return res.status(403).json({ success: false, error: 'Only manager/employer' });
        }
        const branchId = req.user.role === 'employer' ? req.branch : req.user.branch;
        const items = await SyncQueue.find({
            company: req.user.company,
            ...(branchId ? { branch: branchId } : {}),
            status: { $in: ['pending', 'failed', 'conflict'] }
        }).sort({ createdAt: -1 }).limit(100);

        res.json({ success: true, items });
    } catch (err) { next(err); }
});

// POST /api/sync/resolve — review a conflict without discarding its payload
router.post('/resolve', protect, async (req, res, next) => {
    try {
        if (req.user.role !== 'employer' && !req.user.activeRoles?.includes('manager')) return res.status(403).json({ success: false, error: 'Only manager/employer' });
        const { id, resolution, note } = req.body || {};
        if (!id || !resolution) return res.status(400).json({ success: false, error: 'id and resolution are required' });
        const actor = typeof req.user.toObject === 'function' ? req.user.toObject() : req.user;
        const item = await syncService.resolveConflict(id, { ...actor, branch: req.user.role === 'employer' ? req.branch : req.user.branch }, resolution, note);
        res.json({ success: true, item });
    } catch (err) { next(err); }
});

module.exports = router;
