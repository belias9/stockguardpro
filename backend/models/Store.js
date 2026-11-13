const mongoose = require('mongoose');

const storeSchema = new mongoose.Schema({
    company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    branch: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    code: { type: String, required: true, trim: true, uppercase: true, maxlength: 20 },
    address: {
        street: { type: String, default: '' },
        city: { type: String, default: '' },
        state: { type: String, default: '' },
        zipCode: { type: String, default: '' },
        country: { type: String, default: 'Cameroon' }
    },
    manager: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    isActive: { type: Boolean, default: true, index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
}, { timestamps: true });

storeSchema.index({ company: 1, code: 1 }, { unique: true });
storeSchema.index({ company: 1, branch: 1, isActive: 1, name: 1 });

storeSchema.pre('save', function (next) {
    if (this.code) this.code = this.code.toUpperCase().trim();
    next();
});

module.exports = mongoose.model('Store', storeSchema);
