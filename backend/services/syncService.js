/**
 * Sync Service
 * Push queued writes to cloud when online.
 * Local server queue → cloud API.
 */
const SyncQueue = require('../models/SyncQueue');
const SyncChange = require('../models/SyncChange');
const SyncState = require('../models/SyncState');
const SyncSequence = require('../models/SyncSequence');
const crypto = require('crypto');
const logger = require('../utils/logger');
let flushInProgress = false;

function nodeId() {
    return String(process.env.SYNC_NODE_ID || process.env.LOCAL_SERVER_ID || (process.env.APP_MODE === 'cloud' ? 'cloud' : 'local')).trim();
}

async function nextSequence(company) {
    const row = await SyncSequence.findOneAndUpdate(
        { company },
        { $inc: { nextSequence: 1 } },
        { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    return row.nextSequence;
}

async function recordCloudChange({ company, branch = null, action, entityType, entityId, payload, operationId = crypto.randomUUID(), sourceNodeId = 'cloud' }) {
    if (process.env.APP_MODE !== 'cloud') return null;
    const existing = await SyncChange.findOne({ operationId }).lean();
    if (existing) return existing;
    return SyncChange.create({ company, branch: branch || null, action, entityType, entityId, payload, operationId, sourceNodeId, sequence: await nextSequence(company) });
}

// ============================================================
// Queue a write for sync (called by every service on local mode)
// ============================================================
async function queueWrite({ company, branch, action, entityType, entityId, payload }) {
    // Only queue if running in LOCAL mode
    if (process.env.APP_MODE !== 'local') return null;

    try {
        // A receipt can be saved several times during one workflow (assign,
        // collect, serve). Coalesce still-pending updates for the same entity
        // so the cloud receives the newest complete state once, rather than a
        // growing set of duplicate retry records.
        const existing = await SyncQueue.findOne({
            company, branch, action, entityType, entityId,
            status: { $in: ['pending', 'failed'] }
        }).sort({ createdAt: 1 });
        if (existing) {
            existing.payload = payload;
            existing.status = 'pending';
            existing.lockedAt = null;
            existing.nextAttemptAt = new Date();
            existing.error = '';
            await existing.save();
            logger.info('[Sync] Coalesced queued update', { action, entityType, entityId });
            return existing;
        }
        const entry = await SyncQueue.create({
            company,
            branch,
            action,
            entityType,
            entityId,
            payload,
            localId: crypto.randomUUID(),
            nextAttemptAt: new Date()
        });
        logger.info('[Sync] Queued', { action, entityType, entityId });
        return entry;
    } catch (err) {
        logger.error('[Sync] Queue failed:', err.message);
        return null;
    }
}

// ============================================================
// Sign payload with HMAC (replay protection)
// ============================================================
function signPayload(payload, secret) {
    if (!secret || String(secret).length < 32) throw new Error('SYNC_SECRET must contain at least 32 characters');
    return crypto
        .createHmac('sha256', secret)
        .update(JSON.stringify(payload))
        .digest('hex');
}

// ============================================================
// Check internet connectivity
// ============================================================
async function isOnline() {
    if (process.env.APP_MODE !== 'local') return true;
    if (!process.env.CLOUD_API_URL) return false;

    try {
        const res = await fetch(`${process.env.CLOUD_API_URL}/health`, {
            method: 'GET',
            signal: AbortSignal.timeout(5000)
        });
        return res.ok;
    } catch {
        return false;
    }
}

// ============================================================
// Push pending queue to cloud
// ============================================================
async function flushQueue({ company, branch } = {}) {
    if (process.env.APP_MODE !== 'local') return { skipped: true };
    if (!process.env.CLOUD_API_URL) return { skipped: true };
    if (flushInProgress) return { skipped: true, reason: 'flush_in_progress' };

    const online = await isOnline();
    if (!online) {
        logger.info('[Sync] Offline — skipping flush');
        return { skipped: true, reason: 'offline' };
    }

    flushInProgress = true;
    try {
    const results = { success: 0, failed: 0, conflicts: 0 };
    const scope = { ...(company ? { company } : {}), ...(branch ? { branch } : {}) };
    const syncSecret = process.env.SYNC_SECRET;
    if (!syncSecret || syncSecret.length < 32) return { skipped: true, reason: 'SYNC_SECRET is not configured securely' };

    await SyncQueue.updateMany({ ...scope, status: 'syncing', lockedAt: { $lt: new Date(Date.now() - 5 * 60 * 1000) } }, { $set: { status: 'pending', lockedAt: null, error: 'Recovered a stale sync lock', nextAttemptAt: new Date() } });
    for (let i = 0; i < 50; i++) {
        const entry = await SyncQueue.findOneAndUpdate({ ...scope, status: 'pending', $or: [{ nextAttemptAt: { $lte: new Date() } }, { nextAttemptAt: null }] }, { $set: { status: 'syncing', lockedAt: new Date(), lastAttemptAt: new Date() }, $inc: { attempts: 1 } }, { new: true, sort: { createdAt: 1 } });
        if (!entry) break;

        try {
            const body = {
                action: entry.action,
                entityType: entry.entityType,
                entityId: entry.entityId,
                payload: entry.payload,
                localId: entry.localId,
                branch: entry.branch,
                timestamp: entry.createdAt.toISOString()
            };

            const signature = signPayload(body, syncSecret);

            const res = await fetch(`${process.env.CLOUD_API_URL}/sync/receive`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-Sync-Signature': signature,
                    'X-Sync-Branch': entry.branch.toString(),
                    'X-Sync-Company': entry.company.toString(),
                    'X-Sync-Node': nodeId()
                },
                body: JSON.stringify(body),
                signal: AbortSignal.timeout(10000)
            });

            if (res.ok) {
                const data = await res.json();
                entry.status = 'synced';
                entry.lockedAt = null;
                entry.syncedAt = new Date();
                entry.serverId = data.serverId || null;
                entry.operationId = entry.localId;
                entry.direction = 'outbound';
                entry.sourceNodeId = nodeId();
                await entry.save();
                results.success++;
            } else if (res.status === 409) {
                const conflict = await res.json().catch(() => ({}));
                entry.status = 'conflict';
                entry.lockedAt = null;
                entry.conflictReason = String(conflict.error || 'Conflict with cloud data').slice(0, 1000);
                entry.error = String(conflict.error || 'Conflict with cloud data').slice(0, 1000);
                entry.conflictServerSnapshot = conflict.serverRecord || null;
                entry.conflictServerSnapshotAvailable = Object.prototype.hasOwnProperty.call(conflict, 'serverRecord');
                await entry.save();
                results.conflicts++;
            } else {
                throw new Error(`Cloud returned ${res.status}`);
            }
        } catch (err) {
            entry.status = 'pending';
            entry.lockedAt = null;
            entry.nextAttemptAt = new Date(Date.now() + Math.min(15 * 60, 2 ** Math.min(entry.attempts, 14)) * 1000);
            entry.error = err.message;
            await entry.save();
            results.failed++;
        }
    }

    logger.info('[Sync] Flush complete', results);
    return results;
    } finally {
        flushInProgress = false;
    }
}

// ============================================================
// Get queue stats (for UI)
// ============================================================
async function getQueueStats({ company, branch } = {}) {
    const scope = { ...(company ? { company } : {}), ...(branch ? { branch } : {}) };
    const pending = await SyncQueue.countDocuments({ ...scope, status: 'pending' });
    const failed = await SyncQueue.countDocuments({ ...scope, status: 'failed' });
    const conflicts = await SyncQueue.countDocuments({ ...scope, status: 'conflict' });
    const synced = await SyncQueue.countDocuments({ ...scope, status: 'synced' });
    const resolved = await SyncQueue.countDocuments({ ...scope, status: 'resolved' });

    return { pending, failed, conflicts, synced, resolved };
}

async function getSyncState(company) {
    const state = await SyncState.findOne({ company, nodeId: nodeId() }).lean();
    return state || { cloudCursor: 0, nodeId: nodeId() };
}

async function setSyncState(company, values) {
    return SyncState.findOneAndUpdate(
        { company, nodeId: nodeId() },
        { $set: values, $setOnInsert: { company, nodeId: nodeId() } },
        { upsert: true, new: true }
    );
}

function modelMap() {
    return {
        Inventory: require('../models/Inventory'), Receipt: require('../models/Receipt'), Withdrawal: require('../models/Withdrawal'),
        Attendance: require('../models/Attendance'), Salary: require('../models/Salary'), PreRecord: require('../models/PreRecord'),
        Customer: require('../models/Customer'), CustomerOrder: require('../models/CustomerOrder'), CashierSession: require('../models/CashierSession'),
        InventoryAudit: require('../models/InventoryAudit'), AccountingEntry: require('../models/AccountingEntry'), JournalEntry: require('../models/JournalEntry')
    };
}

async function applyInboundChange(change, company) {
    const operationId = `cloud:${change.operationId}`;
    const already = await SyncQueue.findOne({ $or: [{ localId: operationId }, { localId: change.operationId }, { operationId: change.operationId }] }).lean();
    if (already) return { duplicate: true };
    const Model = modelMap()[change.entityType];
    if (!Model) throw new Error(`Unsupported inbound entity: ${change.entityType}`);
    const tenantQuery = { _id: change.entityId, company };
    if (Model.schema.path('branch') && change.branch) tenantQuery.branch = change.branch;
    else if (change.entityType === 'Withdrawal' && change.branch) tenantQuery.$or = [{ sourceBranch: change.branch }, { destinationBranch: change.branch }];
    const rawPayload = structuredClone(change.payload || {});
    const payload = Object.keys(rawPayload).some(key => key.startsWith('$'))
        ? rawPayload
        : { $set: rawPayload };
    if (payload.$set) for (const key of ['_id', 'company', 'branch', 'sourceBranch', 'destinationBranch']) delete payload.$set[key];
    if (change.action === 'CREATE') {
        const found = await Model.findOne({ _id: change.entityId, company });
        if (!found) {
            const doc = new Model({ ...change.payload, company });
            doc.$locals.syncInbound = true;
            await doc.save({ syncInbound: true });
        }
    } else if (change.action === 'UPDATE') {
        const current = await Model.findOne(tenantQuery).lean();
        if (!current) throw new Error('Inbound update target is missing locally; retained for conflict review');
        const incomingRevision = Number(change.payload?.syncRevision || change.payload?.$set?.syncRevision || 0);
        if (incomingRevision && Number(current.syncRevision || 0) > incomingRevision) throw new Error('Local record is newer than inbound cloud update');
        if (!incomingRevision || incomingRevision >= Number(current.syncRevision || 0)) {
            await Model.findOneAndUpdate(tenantQuery, payload, { runValidators: true, new: true, syncInbound: true });
        }
    } else if (change.action === 'DELETE') {
        await Model.findOneAndUpdate(tenantQuery, { $set: { isActive: false, syncRevision: change.payload?.syncRevision || 0 } }, { runValidators: true, syncInbound: true });
    }
    await SyncQueue.create({ company, branch: change.branch || change.payload?.branch || change.payload?.sourceBranch, action: change.action, entityType: change.entityType, entityId: change.entityId, payload: change.payload, localId: operationId, operationId: change.operationId, direction: 'inbound', sourceNodeId: change.sourceNodeId, status: 'synced', syncedAt: new Date(), serverId: change.entityId });
    return { applied: true };
}

async function pullChanges({ company, branch } = {}) {
    if (process.env.APP_MODE !== 'local' || !process.env.CLOUD_API_URL) return { skipped: true, reason: 'not_configured' };
    const syncSecret = process.env.SYNC_SECRET;
    if (!syncSecret || syncSecret.length < 32) return { skipped: true, reason: 'SYNC_SECRET is not configured securely' };
    const state = await getSyncState(company);
    const allowedBranches = String(process.env.LOCAL_ALLOWED_BRANCH_IDS || '').split(',').map(value => value.trim()).filter(Boolean);
    const request = { company: String(company), branch: branch ? String(branch) : '', branches: allowedBranches, nodeId: nodeId(), cursor: state.cloudCursor || 0, limit: 100 };
    const signature = signPayload(request, syncSecret);
    let response;
    try {
        response = await fetch(`${process.env.CLOUD_API_URL}/sync/pull`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Sync-Signature': signature }, body: JSON.stringify(request), signal: AbortSignal.timeout(15000) });
    } catch (err) {
        await setSyncState(company, { lastError: err.message, lastPullAt: new Date() });
        return { skipped: true, reason: 'cloud_unavailable' };
    }
    if (!response.ok) {
        const message = `Cloud pull returned ${response.status}`;
        await setSyncState(company, { lastError: message, lastPullAt: new Date() });
        return { skipped: true, reason: message };
    }
    const data = await response.json();
    let applied = 0, duplicates = 0, conflicts = 0;
    for (const change of data.changes || []) {
        try {
            const result = await applyInboundChange(change, company);
            if (result.duplicate) duplicates++; else applied++;
            await setSyncState(company, { cloudCursor: change.sequence, lastPullAt: new Date(), lastSuccessfulSyncAt: new Date(), lastError: '' });
        } catch (err) {
            conflicts++;
            logger.error('[Sync] Inbound change retained for review', { operationId: change.operationId, error: err.message });
            await SyncQueue.findOneAndUpdate({ localId: `cloud:${change.operationId}` }, { $set: { company, branch: change.branch || change.payload?.branch || change.payload?.sourceBranch, action: change.action, entityType: change.entityType, entityId: change.entityId, payload: change.payload, localId: `cloud:${change.operationId}`, operationId: change.operationId, direction: 'inbound', sourceNodeId: change.sourceNodeId, status: 'conflict', error: err.message, conflictReason: 'Inbound cloud change could not be applied' } }, { upsert: true, new: true });
            break;
        }
    }
    return { applied, duplicates, conflicts, cursor: (data.nextCursor ?? state.cloudCursor ?? 0) };
}

// Publish LAN clients to the cloud platform and receive the current block list.
// Device records are intentionally kept local for enforcement, while the cloud
// receives a presence mirror for Super Admin monitoring and control.
async function publishDevicePresence() {
    if (process.env.APP_MODE !== 'local' || !process.env.CLOUD_API_URL || !process.env.LOCAL_COMPANY_ID || !process.env.LOCAL_SERVER_ID || !process.env.LOCAL_ACTIVATION_ID) return { skipped: true };
    const LocalServerDevice = require('../models/LocalServerDevice');
    const devices = await LocalServerDevice.find({ activation: process.env.LOCAL_ACTIVATION_ID }).select('deviceId firstSeenAt lastSeenAt lastSeenIp userAgent lastUser blocked').lean();
    const body = {
        company: String(process.env.LOCAL_COMPANY_ID),
        serverId: String(process.env.LOCAL_SERVER_ID),
        activationId: String(process.env.LOCAL_ACTIVATION_ID),
        devices: devices.map(device => ({ deviceId: device.deviceId, firstSeenAt: device.firstSeenAt, lastSeenAt: device.lastSeenAt, lastSeenIp: device.lastSeenIp, userAgent: device.userAgent, lastUser: device.lastUser ? String(device.lastUser) : null, blocked: Boolean(device.blocked) }))
    };
    const signature = signPayload(body, process.env.SYNC_SECRET);
    const response = await fetch(`${String(process.env.CLOUD_API_URL).replace(/\/$/, '')}/sync/device-presence`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Sync-Signature': signature }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error(`Device presence returned ${response.status}`);
    const result = await response.json();
    for (const deviceId of result.blockedDeviceIds || []) await LocalServerDevice.updateOne({ activation: process.env.LOCAL_ACTIVATION_ID, deviceId }, { $set: { blocked: true } });
    return result;
}

async function syncPlatformConfig() {
    if (process.env.APP_MODE !== 'local' || !process.env.CLOUD_API_URL || !process.env.LOCAL_COMPANY_ID || !process.env.LOCAL_SERVER_ID) return { skipped: true };
    const body = { company: String(process.env.LOCAL_COMPANY_ID), serverId: String(process.env.LOCAL_SERVER_ID) };
    const response = await fetch(`${String(process.env.CLOUD_API_URL).replace(/\/$/, '')}/sync/platform-config`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Sync-Signature': signPayload(body, process.env.SYNC_SECRET) }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error(`Platform config returned ${response.status}`);
    const snapshot = await response.json();
    const SubscriptionPlan = require('../models/SubscriptionPlan'); const Subscription = require('../models/Subscription'); const Company = require('../models/company'); const User = require('../models/User');
    const localPlans = new Map();
    for (const remote of snapshot.plans || []) { const plan = await SubscriptionPlan.findOneAndUpdate({ key: remote.key }, { $set: { name: remote.name, supportLevel: remote.supportLevel, reportingLevel: remote.reportingLevel, features: remote.features || [], aiServices: remote.aiServices, limits: remote.limits || {}, prices: remote.prices || {}, active: remote.active !== false } }, { upsert: true, new: true, setDefaultsOnInsert: true }); localPlans.set(remote.key, plan); }
    for (const remote of snapshot.users || []) { if (!remote._id || !remote.password) continue; const identity = [{ _id: remote._id }, ...(remote.email ? [{ company: process.env.LOCAL_COMPANY_ID, email: remote.email }] : []), ...(remote.employeeId ? [{ company: process.env.LOCAL_COMPANY_ID, employeeId: remote.employeeId }] : [])]; const existing = await User.findOne({ $or: identity }).select('_id').lean(); await User.findOneAndUpdate(existing ? { _id: existing._id } : { _id: remote._id }, { $set: { company: process.env.LOCAL_COMPANY_ID, branch: remote.branch || null, managedBranches: remote.managedBranches || [], assignedWarehouses: remote.assignedWarehouses || [], firstName: remote.firstName, lastName: remote.lastName, email: remote.email, phone: remote.phone, preferredLanguage: remote.preferredLanguage || 'en', password: remote.password, role: remote.role, roles: remote.roles || [], activeRoles: remote.activeRoles || [], delegatedPermissions: remote.delegatedPermissions || [], employerPermissions: remote.employerPermissions || [], employeeId: remote.employeeId, isMainStock: Boolean(remote.isMainStock), isActive: remote.isActive !== false, accountClosed: Boolean(remote.accountClosed), closedAt: remote.closedAt || null, closedReason: remote.closedReason || null, lastLogin: remote.lastLogin || null, emailVerified: remote.emailVerified !== false } }, { upsert: true, new: true, setDefaultsOnInsert: true }); }
    if (snapshot.subscription) { const localPlan = snapshot.subscription.plan?.key ? localPlans.get(snapshot.subscription.plan.key) || await SubscriptionPlan.findOne({ key: snapshot.subscription.plan.key }) : null; if (localPlan) await Subscription.findOneAndUpdate({ company: process.env.LOCAL_COMPANY_ID }, { $set: { plan: localPlan._id, billingCycle: snapshot.subscription.billingCycle, currency: snapshot.subscription.currency, status: snapshot.subscription.status, trialStartedAt: snapshot.subscription.trialStartedAt, trialEndsAt: snapshot.subscription.trialEndsAt, startedAt: snapshot.subscription.startedAt, expiresAt: snapshot.subscription.expiresAt, gracePeriodDays: snapshot.subscription.gracePeriodDays, accessPolicy: snapshot.subscription.accessPolicy } }, { upsert: true, new: true, setDefaultsOnInsert: true }); }
    const selected = snapshot.subscription?.plan?.key ? (localPlans.get(snapshot.subscription.plan.key) || await SubscriptionPlan.findOne({ key: snapshot.subscription.plan.key }).lean()) : null;
    if (selected) { const known = ['ai', 'ai_general_manager', 'whatsapp', 'sync', 'inventoryMode', 'customerWhatsApp', 'multiCurrency', 'local_server']; const enabled = new Set(selected.features || []); await Company.updateOne({ _id: process.env.LOCAL_COMPANY_ID }, { $set: { features: Object.fromEntries(known.map(key => [key, enabled.has(key)])), aiServices: selected.aiServices || [] } }); }
    return { synced: true, plans: (snapshot.plans || []).length };
}

async function pushLocalUsers() {
    if (process.env.APP_MODE !== 'local' || !process.env.CLOUD_API_URL || !process.env.LOCAL_COMPANY_ID || !process.env.LOCAL_SERVER_ID) return { skipped: true };
    const User = require('../models/User'); const users = await User.find({ company: process.env.LOCAL_COMPANY_ID, syncOrigin: 'local' }).select('+password').select('company branch managedBranches assignedWarehouses firstName lastName email phone preferredLanguage password role roles activeRoles delegatedPermissions employerPermissions employeeId isMainStock isActive accountClosed closedAt closedReason emailVerified').lean();
    if (!users.length) return { skipped: true, users: 0 };
    const body = { company: String(process.env.LOCAL_COMPANY_ID), serverId: String(process.env.LOCAL_SERVER_ID), users };
    const response = await fetch(`${String(process.env.CLOUD_API_URL).replace(/\/$/, '')}/sync/user-push`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Sync-Signature': signPayload(body, process.env.SYNC_SECRET) }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`User push returned ${response.status}`);
    const result = await response.json();
    for (const mapping of result.mappings || []) await User.updateOne({ _id: mapping.localId }, { $set: { employeeId: mapping.employeeId, syncOrigin: 'cloud', syncLastPushedAt: new Date() } });
    await User.updateMany({ _id: { $in: users.map(user => user._id) } }, { $set: { syncOrigin: 'cloud', syncLastPushedAt: new Date() } });
    return { pushed: users.length, mappings: (result.mappings || []).length };
}

// ============================================================
// Retry failed queue items
// ============================================================
async function retryFailed({ company, branch } = {}) {
    const scope = { status: 'failed', ...(company ? { company } : {}), ...(branch ? { branch } : {}) };
    await SyncQueue.updateMany(
        scope,
        { $set: { status: 'pending', attempts: 0, lockedAt: null, nextAttemptAt: new Date(), error: '', conflictReason: '' } }
    );
    return flushQueue({ company, branch });
}

async function resolveConflict(id, user, resolution, note = '') {
    const allowed = ['accept_local', 'keep_server', 'dismiss'];
    if (!allowed.includes(resolution)) throw new Error('Unsupported sync conflict resolution');
    const item = await SyncQueue.findOneAndUpdate(
        { _id: id, company: user.company, ...(user.branch ? { branch: user.branch } : {}), status: 'conflict' },
        { $set: resolution === 'accept_local'
            ? { status: 'pending', attempts: 0, nextAttemptAt: new Date(), resolvedAt: null, resolvedBy: null, lockedAt: null, error: note || 'Local version accepted; queued for synchronization', conflictReason: `accept_local${note ? `: ${note}` : ''}` }
            : { status: 'resolved', resolvedAt: new Date(), resolvedBy: user._id, error: note || `Resolved by manager: ${resolution}`, conflictReason: `${resolution}${note ? `: ${note}` : ''}`, lockedAt: null } },
        { new: true }
    );
    if (!item) throw new Error('Sync conflict not found or already resolved');

    if (resolution === 'accept_local') {
        const result = await flushQueue({ company: user.company, branch: user.branch });
        if (result.conflicts) throw new Error('The local version conflicted again and remains pending review');
        return (await SyncQueue.findById(id)) || item;
    }

    if (resolution === 'keep_server' && item.conflictServerSnapshotAvailable) {
        const models = {
            Inventory: require('../models/Inventory'), Receipt: require('../models/Receipt'), Withdrawal: require('../models/Withdrawal'),
            Attendance: require('../models/Attendance'), Salary: require('../models/Salary'), PreRecord: require('../models/PreRecord'),
            Customer: require('../models/Customer'), CustomerOrder: require('../models/CustomerOrder'), CashierSession: require('../models/CashierSession'),
            InventoryAudit: require('../models/InventoryAudit'), AccountingEntry: require('../models/AccountingEntry'), JournalEntry: require('../models/JournalEntry')
        };
        const Model = models[item.entityType];
        if (Model) {
            const scope = { _id: item.entityId, company: user.company };
            if (Model.schema.path('branch')) scope.branch = item.branch;
            if (item.conflictServerSnapshot) {
                const snapshot = { ...item.conflictServerSnapshot };
                for (const key of ['_id', 'company', 'branch', 'sourceBranch', 'destinationBranch']) delete snapshot[key];
                await Model.findOneAndUpdate(scope, { $set: snapshot }, { runValidators: true });
            } else {
                await Model.findOneAndUpdate(scope, { $set: { isActive: false } }, { runValidators: true });
            }
        }
    }
    return item;
}

// ============================================================
// Start background worker (runs every 30s)
// ============================================================
function startSyncWorker() {
    if (process.env.APP_MODE !== 'local') return;
    if (!process.env.CLOUD_API_URL) return;

    logger.info('[Sync] Worker started (every 30s)');

    SyncQueue.updateMany({ status: 'syncing', $or: [{ lockedAt: { $lt: new Date(Date.now() - 5 * 60 * 1000) } }, { lockedAt: null, lastAttemptAt: { $lt: new Date(Date.now() - 5 * 60 * 1000) } }] }, { $set: { status: 'pending', lockedAt: null, nextAttemptAt: new Date(), error: 'Recovered a stale sync attempt after server restart' } }).catch(err => logger.error('[Sync] Could not recover stale queue items:', err.message));

    setInterval(async () => {
        try {
            await flushQueue();
            await pushLocalUsers();
            await syncPlatformConfig();
            await publishDevicePresence();
            const companyIds = process.env.LOCAL_COMPANY_ID
                ? [process.env.LOCAL_COMPANY_ID]
                : await SyncQueue.distinct('company', { direction: 'outbound', status: { $in: ['pending', 'syncing'] } });
            for (const company of companyIds) await pullChanges({ company });
        } catch (err) {
            logger.error('[Sync] Worker error:', err.message);
        }
    }, parseInt(process.env.SYNC_INTERVAL_MS) || 30000);
}

module.exports = {
    queueWrite,
    isOnline,
    flushQueue,
    getQueueStats,
    retryFailed,
    resolveConflict,
    startSyncWorker,
    signPayload,
    recordCloudChange,
    pullChanges,
    publishDevicePresence,
    syncPlatformConfig,
    pushLocalUsers,
    getSyncState
};
