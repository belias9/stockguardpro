const mongoose = require('mongoose');

const syncSequenceSchema = new mongoose.Schema({
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, unique: true },
    nextSequence: { type: Number, default: 0 }
}, { versionKey: false });

module.exports = mongoose.model('SyncSequence', syncSequenceSchema);
