const PlatformSetting = require('../models/PlatformSetting');
let cachedName = null;
let cacheUntil = 0;

async function getPlatformName() {
    if (cachedName && cacheUntil > Date.now()) return cachedName;
    try {
        const settings = await PlatformSetting.findOne({ key: 'global' }).select('platformName').lean();
        const name = String(settings?.platformName || process.env.PLATFORM_NAME || 'StockGuardPro').replace(/[\u0000-\u001f\u007f]/g, '').trim();
        cachedName = name.slice(0, 120) || 'StockGuardPro';
    } catch (_) {
        cachedName = String(process.env.PLATFORM_NAME || 'StockGuardPro').slice(0, 120);
    }
    cacheUntil = Date.now() + 60_000;
    return cachedName;
}

function clearPlatformNameCache() { cachedName = null; cacheUntil = 0; }
module.exports = { getPlatformName, clearPlatformNameCache };
