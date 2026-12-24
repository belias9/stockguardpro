const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { protect, authorize } = require('../../middleware/auth');
const Company = require('../../models/company');
const Customization = require('../../models/Customization');

router.use(protect, authorize('employer'));

const uploadDir = path.join(__dirname, '../../uploads/logos');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

// Store new logos in MongoDB so they remain available when requests move
// between Render, Railway, or a local server. The existing filesystem path is
// retained for backwards compatibility with older logos.
const storage = multer.memoryStorage();

const upload = multer({
    storage,
    limits: { fileSize: 2 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        if (['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) cb(null, true);
        else cb(new Error('Only JPEG, PNG, or WebP images are allowed'));
    }
});

router.post('/upload', upload.single('logo'), async (req, res, next) => {
    try {
        if (!req.file) return res.status(400).json({ success: false, error: 'No file uploaded' });
        const url = `data:${req.file.mimetype};base64,${req.file.buffer.toString('base64')}`;
        const custom = await Customization.getForCompany(req.user.company);
        custom.receiptTemplate.logoUrl = url;
        await custom.save();
        
        res.json({ success: true, logoUrl: url });
    } catch (err) { next(err); }
});

// Auto-generate a simple letter-based logo
router.post('/generate', async (req, res, next) => {
    try {
        const company = await Company.findById(req.user.company);
        const initial = (company.name || 'S').charAt(0).toUpperCase().replace(/[&<>"']/g, '');
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 200 200">
            <rect width="200" height="200" fill="#2563eb" rx="20"/>
            <text x="100" y="130" font-family="Arial, sans-serif" font-size="100" font-weight="bold" fill="white" text-anchor="middle">${initial}</text>
        </svg>`;
        const url = `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
        
        const custom = await Customization.getForCompany(req.user.company);
        custom.receiptTemplate.logoUrl = url;
        await custom.save();
        
        res.json({ success: true, logoUrl: url });
    } catch (err) { next(err); }
});

module.exports = router;
