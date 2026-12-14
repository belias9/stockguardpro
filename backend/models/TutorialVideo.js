const mongoose = require('mongoose');

const schema = new mongoose.Schema({
    role: { type: String, enum: ['employer', 'manager', 'cashier', 'sales', 'shop_buyer', 'stock', 'main_stock', 'accounting', 'employee'], required: true, unique: true },
    title: { type: String, trim: true, maxlength: 160, default: 'Workflow tutorial' },
    taskKey: { type: String, trim: true, maxlength: 160, default: '' },
    page: { type: String, trim: true, maxlength: 80, default: '' },
    slideIndex: { type: Number, min: 0, default: null },
    videoUrl: { type: String, trim: true, maxlength: 2000, default: '' },
    videoData: { type: String, maxlength: 30000000, default: '' },
    videoMimeType: { type: String, trim: true, maxlength: 80, default: '' },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'PlatformAdmin', default: null }
}, { timestamps: true });

module.exports = mongoose.model('TutorialVideo', schema);
