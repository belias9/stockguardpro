const fs = require('fs');
const crypto = require('crypto');

const args = process.argv.slice(2);
const value = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : ''; };
const command = args[0];

if (command === 'generate') {
    const pair = crypto.generateKeyPairSync('rsa', { modulusLength: 3072, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
    fs.writeFileSync(value('--private-key'), pair.privateKey, { mode: 0o600 });
    fs.writeFileSync(value('--public-key'), pair.publicKey);
    process.exit(0);
}
if (command === 'sign') {
    const manifest = fs.readFileSync(value('--manifest'));
    const signer = crypto.createSign('RSA-SHA256'); signer.update(manifest); signer.end();
    fs.writeFileSync(value('--signature'), signer.sign(fs.readFileSync(value('--private-key'))).toString('base64'));
    process.exit(0);
}
if (command === 'verify') {
    const manifest = fs.readFileSync(value('--manifest'));
    const verifier = crypto.createVerify('RSA-SHA256'); verifier.update(manifest); verifier.end();
    if (!verifier.verify(fs.readFileSync(value('--public-key')), Buffer.from(fs.readFileSync(value('--signature'), 'utf8').trim(), 'base64'))) process.exit(2);
    process.exit(0);
}
console.error('Usage: generate|sign|verify'); process.exit(1);
