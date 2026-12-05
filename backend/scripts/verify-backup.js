require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function main() {
    const supplied = process.argv[2];
    if (!supplied) throw new Error('Pass a .archive.gz backup path: npm run verify:backup -- <archive-path>');
    const archivePath = path.resolve(supplied);
    const manifestPath = `${archivePath}.sha256`;
    if (!fs.existsSync(archivePath) || !fs.statSync(archivePath).isFile()) throw new Error('Backup archive does not exist');
    if (!fs.existsSync(manifestPath)) throw new Error('Backup SHA-256 manifest is missing');
    const expected = fs.readFileSync(manifestPath, 'utf8').trim().split(/\s+/)[0];
    if (!/^[a-f0-9]{64}$/i.test(expected)) throw new Error('Backup manifest contains an invalid SHA-256 digest');
    const actual = crypto.createHash('sha256').update(fs.readFileSync(archivePath)).digest('hex');
    if (actual.toLowerCase() !== expected.toLowerCase()) throw new Error('Backup checksum does not match its manifest');
    console.log(`Backup checksum verified: ${archivePath}`);
}

try { main(); } catch (err) { console.error(`Backup verification failed: ${err.message}`); process.exitCode = 1; }
