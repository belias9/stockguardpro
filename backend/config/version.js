const fs = require('fs');
const path = require('path');
const packageInfo = require('../package.json');
let packagedVersion = '';
try {
    packagedVersion = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'manifest.json'), 'utf8')).version || '';
} catch {}
module.exports = String(process.env.APP_VERSION || packagedVersion || packageInfo.version || '0.0.0').trim();
