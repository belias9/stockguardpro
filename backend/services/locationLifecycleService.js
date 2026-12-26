const crypto = require('crypto');
const Branch = require('../models/Branch');
const Warehouse = require('../models/Warehouse');
const ArchiveRecord = require('../models/ArchiveRecord');

function hashPayload(payload) {
    return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

async function archiveLocation(location, recordType) {
    if (!location?._id || !location.company) return null;
    const payload = typeof location.toObject === 'function' ? location.toObject() : location;
    const sourceCollection = recordType === 'Branch' ? 'DeletedBranch' : 'DeletedWarehouse';
    return ArchiveRecord.findOneAndUpdate(
        { company: location.company, sourceCollection, originalId: location._id },
        {
            $set: {
                branch: recordType === 'Branch' ? location._id : location.branch || null,
                warehouse: recordType === 'Warehouse' ? location._id : null,
                recordType,
                originalCreatedAt: location.createdAt || null,
                transactionDate: location.deletedAt || new Date(),
                payload,
                integrityHash: hashPayload(payload)
            },
            $setOnInsert: { archivedAt: new Date() }
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
    );
}

async function purgeDeletedLocations(retentionDays = 30) {
    const cutoff = new Date(Date.now() - retentionDays * 86400000);
    const branches = await Branch.find({ isDeleted: true, deletedAt: { $lte: cutoff } });
    let removedBranches = 0;
    let removedWarehouses = 0;
    for (const branch of branches) {
        const warehouses = await Warehouse.find({ branch: branch._id, isDeleted: true });
        for (const warehouse of warehouses) {
            await archiveLocation(warehouse, 'Warehouse');
            await Warehouse.deleteOne({ _id: warehouse._id });
            removedWarehouses += 1;
        }
        await archiveLocation(branch, 'Branch');
        await Branch.deleteOne({ _id: branch._id });
        removedBranches += 1;
    }
    const warehouses = await Warehouse.find({ isDeleted: true, deletedAt: { $lte: cutoff } });
    for (const warehouse of warehouses) {
        await archiveLocation(warehouse, 'Warehouse');
        await Warehouse.deleteOne({ _id: warehouse._id });
        removedWarehouses += 1;
    }
    return { removedBranches, removedWarehouses, cutoff };
}

module.exports = { archiveLocation, purgeDeletedLocations };
