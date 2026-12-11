/**
 * Sync Service
 * Push queued writes to cloud when online.
 * Local server queue → cloud API.
 */
const SyncQueue = require('../models/SyncQueue');
const crypto = require('crypto');
const logger = require('../utils/logger');
let flushInProgress = false;

// ============================================================
// Queue a write for sync (called by every service on local mode)
// ============================================================
async function queueWrite({ company, branch, action, entityType, entityId, payload }) {
    // Only queue if running in LOCAL mode
    if (process.env.APP_MODE !== 'local') return null;

    try {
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
        const entry = await SyncQueue.findOneAndUpdate({ ...scope, status: 'pending', attempts: { $lt: 5 }, $or: [{ nextAttemptAt: { $lte: new Date() } }, { nextAttemptAt: null }] }, { $set: { status: 'syncing', lockedAt: new Date(), lastAttemptAt: new Date() }, $inc: { attempts: 1 } }, { new: true, sort: { createdAt: 1 } });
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
                    'X-Sync-Company': entry.company.toString()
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
            entry.status = entry.attempts >= 5 ? 'failed' : 'pending';
            entry.lockedAt = null;
            entry.nextAttemptAt = new Date(Date.now() + Math.min(60, 2 ** entry.attempts) * 1000);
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
    signPayload
};
