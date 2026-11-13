const mongoose = require('mongoose');

const archiveRecordSchema = new mongoose.Schema({
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    branch: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', default: null, index: true },
    warehouse: { type: mongoose.Schema.Types.ObjectId, ref: 'Warehouse', default: null, index: true },
    sourceCollection: { type: String, required: true, index: true },
    originalId: { type: mongoose.Schema.Types.ObjectId, required: true },
    recordType: { type: String, required: true, index: true },
    originalCreatedAt: { type: Date, default: null, index: true },
    transactionDate: { type: Date, default: null, index: true },
    archivedAt: { type: Date, default: Date.now, index: true },
    payload: { type: mongoose.Schema.Types.Mixed, required: true },
    integrityHash: { type: String, required: true },
    retrievalCount: { type: Number, default: 0 },
    lastRetrievedAt: { type: Date, default: null }
}, { timestamps: true });

archiveRecordSchema.index({ company: 1, sourceCollection: 1, originalId: 1 }, { unique: true });
archiveRecordSchema.index({ company: 1, recordType: 1, transactionDate: -1 });
archiveRecordSchema.index({ company: 1, originalCreatedAt: -1 });

module.exports = mongoose.model('ArchiveRecord', archiveRecordSchema);
