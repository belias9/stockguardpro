const crypto = require('crypto');
const ArchiveRecord = require('../models/ArchiveRecord');
const ArchiveProgress = require('../models/ArchiveProgress');
const RetentionPolicy = require('../models/RetentionPolicy');
const SyncQueue = require('../models/SyncQueue');
const auditHelper = require('../utils/auditHelper');

const COLLECTIONS = {
    receipts: require('../models/Receipt'),
    preRecords: require('../models/PreRecord'),
    withdrawals: require('../models/Withdrawal'),
    inventoryAudits: require('../models/InventoryAudit'),
    accountingEntries: require('../models/AccountingEntry'),
    journalEntries: require('../models/JournalEntry'),
    cashierSessions: require('../models/CashierSession'),
    endOfDayReports: require('../models/EndOfDayReport'),
    customerOrders: require('../models/CustomerOrder'),
    communications: require('../models/Communication'),
    biometricEvents: require('../models/BiometricEvent'),
    attendance: require('../models/Attendance'),
    salaries: require('../models/Salary'),
    auditLogs: require('../models/AuditLog')
};

async function getPolicy(company, userId = null) {
    return RetentionPolicy.findOneAndUpdate(
        { company },
        { $setOnInsert: { company, updatedBy: userId } },
        { new: true, upsert: true, setDefaultsOnInsert: true }
    );
}

function hashPayload(payload) {
    return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

async function searchArchives(req) {
    const { type, reference, search, startDate, endDate } = req.query;
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 50));
    const query = { company: req.user.company };
    if (type) query.recordType = String(type).slice(0, 80);
    if (reference) {
        const ref = String(reference).trim().slice(0, 160);
        query.$or = [{ 'payload.receiptId': ref }, { 'payload.preRecordId': ref }, { 'payload.withdrawalId': ref }, { originalId: ref }];
    }
    if (search) {
        const term = String(search).trim().slice(0, 100);
        if (term) query.$and = [...(query.$and || []), { $or: [
            { 'payload.customer.name': { $regex: term, $options: 'i' } },
            { 'payload.customer.phone': { $regex: term, $options: 'i' } },
            { 'payload.supplier.name': { $regex: term, $options: 'i' } },
            { 'payload.supplier.contact': { $regex: term, $options: 'i' } }
        ] }];
    }
    if (startDate || endDate) {
        query.transactionDate = {};
        if (startDate && Number.isFinite(new Date(startDate).getTime())) query.transactionDate.$gte = new Date(startDate);
        if (endDate && Number.isFinite(new Date(endDate).getTime())) query.transactionDate.$lte = new Date(endDate);
    }
    const skip = (page - 1) * limit;
    const [records, total] = await Promise.all([
        ArchiveRecord.find(query).sort({ transactionDate: -1, archivedAt: -1 }).skip(skip).limit(limit),
        ArchiveRecord.countDocuments(query)
    ]);
    return { records, total, page, pages: Math.ceil(total / limit) };
}

async function getArchiveStatus(company) {
    const [categories, progress, retrievals] = await Promise.all([
        ArchiveRecord.aggregate([{ $match: { company: require('mongoose').Types.ObjectId.createFromHexString(String(company)) } }, { $group: { _id: '$recordType', count: { $sum: 1 } } }, { $sort: { _id: 1 } }]),
        ArchiveProgress.find({ company }).sort({ sourceCollection: 1 }).lean(),
        ArchiveRecord.aggregate([{ $match: { company: require('mongoose').Types.ObjectId.createFromHexString(String(company)) } }, { $group: { _id: null, count: { $sum: '$retrievalCount' }, lastRetrievedAt: { $max: '$lastRetrievedAt' } } }])
    ]);
    return {
        totalArchived: categories.reduce((sum, row) => sum + row.count, 0),
        categories: categories.map(row => ({ type: row._id, count: row.count })),
        jobs: progress.map(job => ({ sourceCollection: job.sourceCollection, retentionDays: job.retentionDays, lastCompletedAt: job.lastCompletedAt, lastErrorAt: job.lastErrorAt, lastError: job.lastError })),
        retrievalCount: retrievals[0]?.count || 0,
        lastRetrievedAt: retrievals[0]?.lastRetrievedAt || null
    };
}

async function retrieveArchive(req, id) {
    const record = await ArchiveRecord.findOne({ _id: id, company: req.user.company });
    if (!record) throw { status: 404, message: 'Archived record not found' };
    if (hashPayload(record.payload) !== record.integrityHash) throw { status: 409, message: 'Archived record integrity check failed' };
    record.retrievalCount += 1;
    record.lastRetrievedAt = new Date();
    await record.save();
    return record;
}

async function archiveEligible(companyId, options = {}) {
    const policy = await getPolicy(companyId);
    if (!policy.archiveEnabled) return { archived: 0, skipped: true };
    const now = new Date();
    const cutoff = new Date(now.getTime() - policy.activeOperationalDays * 86400000);
    let archived = 0;
    const batchSize = Math.min(500, Math.max(1, Number(options.batchSize) || 100));
    for (const [sourceCollection, Model] of Object.entries(COLLECTIONS)) {
        const categoryDays = policy.categoryDays?.get?.(sourceCollection) || policy.activeOperationalDays;
        const categoryCutoff = new Date(now.getTime() - categoryDays * 86400000);
        const progress = await ArchiveProgress.findOneAndUpdate(
            { company: companyId, sourceCollection },
            { $setOnInsert: { company: companyId, sourceCollection, retentionDays: categoryDays } },
            { new: true, upsert: true, setDefaultsOnInsert: true }
        );
        if (progress.retentionDays !== categoryDays) {
            progress.retentionDays = categoryDays;
            progress.lastScannedCreatedAt = null;
            progress.lastScannedId = null;
            progress.lastCompletedAt = null;
        }

        const query = { company: companyId, createdAt: { $lt: categoryCutoff } };
        if (progress.lastScannedCreatedAt && progress.lastScannedId) {
            query.$or = [
                { createdAt: { $gt: progress.lastScannedCreatedAt, $lt: categoryCutoff } },
                { createdAt: progress.lastScannedCreatedAt, _id: { $gt: progress.lastScannedId } }
            ];
        }
        const records = await Model.find(query).sort({ createdAt: 1, _id: 1 }).limit(batchSize).lean();
        let blockedBySync = false;
        for (const payload of records) {
            const unresolvedSync = await SyncQueue.exists({
                company: companyId,
                entityType: Model.modelName,
                entityId: payload._id,
                status: { $in: ['pending', 'syncing', 'failed', 'conflict'] }
            });
            if (unresolvedSync) {
                progress.lastErrorAt = now;
                progress.lastError = `Waiting for synchronization of ${Model.modelName}:${payload._id}`;
                await progress.save();
                // Keep the cursor before unresolved records so a later run retries them.
                blockedBySync = true;
                break;
            }
            const sourceHash = hashPayload(payload);
            let archive = await ArchiveRecord.findOne({ company: companyId, sourceCollection, originalId: payload._id });
            let createdNow = false;
            if (!archive) {
                try {
                    archive = await ArchiveRecord.create({
                        company: companyId,
                        branch: payload.branch || null,
                        warehouse: payload.warehouse || null,
                        sourceCollection,
                        originalId: payload._id,
                        recordType: sourceCollection,
                        originalCreatedAt: payload.createdAt || null,
                        transactionDate: payload.purchaseDate || payload.entryDate || payload.transactionDate || payload.recordedAt || payload.date || payload.createdAt || null,
                        payload,
                        integrityHash: sourceHash
                    });
                    createdNow = true;
                    archived += 1;
                } catch (error) {
                    if (error.code !== 11000) throw error;
                    archive = await ArchiveRecord.findOne({ company: companyId, sourceCollection, originalId: payload._id });
                }
            }
            if (!archive || hashPayload(archive.payload) !== archive.integrityHash || (createdNow && archive.integrityHash !== sourceHash)) {
                throw new Error(`Archive integrity verification failed for ${sourceCollection}:${payload._id}`);
            }
            progress.lastScannedCreatedAt = payload.createdAt;
            progress.lastScannedId = payload._id;
            progress.lastErrorAt = null;
            progress.lastError = null;
            await progress.save();
        }
        if (records.length < batchSize && !blockedBySync) {
            progress.lastCompletedAt = now;
            await progress.save();
        }
    }
    return { archived, cutoff };
}

async function runScheduledArchive() {
    const Company = require('../models/company');
    const companies = await Company.find({ isActive: true }).select('_id');
    const results = [];
    for (const company of companies) {
        try {
            const policy = await getPolicy(company._id);
            const now = new Date();
            const due = policy.schedule === 'daily' ||
                (policy.schedule === 'weekly' && now.getDay() === 0) ||
                (policy.schedule === 'monthly' && now.getDate() === 1);
            results.push({ company: company._id, ...(due ? await archiveEligible(company._id) : { skipped: true, reason: 'schedule' }) });
        }
        catch (error) { results.push({ company: company._id, error: error.message }); }
    }
    return results;
}

async function updatePolicy(req, data) {
    const allowed = ['activeOperationalDays', 'archiveDays', 'backupRetentionDays', 'categoryDays', 'archiveEnabled', 'schedule'];
    const update = {};
    for (const key of allowed) if (data[key] !== undefined) update[key] = data[key];
    for (const key of ['activeOperationalDays', 'archiveDays', 'backupRetentionDays']) {
        if (update[key] !== undefined && (!Number.isInteger(Number(update[key])) || Number(update[key]) < 1 || Number(update[key]) > 36500)) {
            throw Object.assign(new Error(`${key} must be a whole number between 1 and 36500 days`), { status: 400 });
        }
        if (update[key] !== undefined) update[key] = Number(update[key]);
    }
    if (update.schedule !== undefined && !['daily', 'weekly', 'monthly'].includes(update.schedule)) {
        throw Object.assign(new Error('schedule must be daily, weekly, or monthly'), { status: 400 });
    }
    if (update.archiveEnabled !== undefined) {
        if (typeof update.archiveEnabled === 'string' && ['true', 'false'].includes(update.archiveEnabled.toLowerCase())) update.archiveEnabled = update.archiveEnabled.toLowerCase() === 'true';
        if (typeof update.archiveEnabled !== 'boolean') throw Object.assign(new Error('archiveEnabled must be a boolean'), { status: 400 });
    }
    if (update.categoryDays !== undefined) {
        if (!update.categoryDays || typeof update.categoryDays !== 'object' || Array.isArray(update.categoryDays)) {
            throw Object.assign(new Error('categoryDays must be an object of record categories and day counts'), { status: 400 });
        }
        for (const [category, days] of Object.entries(update.categoryDays)) {
            if (!Object.hasOwn(COLLECTIONS, category) || !Number.isInteger(Number(days)) || Number(days) < 1 || Number(days) > 36500) {
                throw Object.assign(new Error(`Invalid retention setting for ${category}`), { status: 400 });
            }
            update.categoryDays[category] = Number(days);
        }
    }
    update.updatedBy = req.user._id;
    const policy = await RetentionPolicy.findOneAndUpdate({ company: req.user.company }, update, { new: true, upsert: true, setDefaultsOnInsert: true });
    await auditHelper.log(req, { action: 'SETTINGS_UPDATE', entityType: 'Settings', entityName: 'retention-policy' });
    return policy;
}

module.exports = { getPolicy, searchArchives, getArchiveStatus, retrieveArchive, archiveEligible, runScheduledArchive, updatePolicy };
