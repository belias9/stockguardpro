const mongoose = require('mongoose');

const sequenceSchema = new mongoose.Schema({
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    key: { type: String, required: true },
    value: { type: Number, default: 0 }
}, { timestamps: true });

sequenceSchema.index({ company: 1, key: 1 }, { unique: true });

module.exports = mongoose.model('Sequence', sequenceSchema);
