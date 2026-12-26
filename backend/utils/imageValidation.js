// Five megabytes is large enough for clear supplier receipts and product
// photos while still keeping base64 request sizes bounded.
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const DATA_IMAGE_PATTERN = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/i;

function dataImageBytes(value) {
    const match = String(value || '').match(DATA_IMAGE_PATTERN);
    if (!match) return null;
    const base64 = match[2].replace(/=+$/, '');
    return Math.floor(base64.length * 3 / 4);
}

function isValidImageReference(value) {
    if (typeof value !== 'string') return false;
    if (/^https:\/\//i.test(value)) return true;
    const bytes = dataImageBytes(value);
    return bytes !== null && bytes <= MAX_IMAGE_BYTES;
}

module.exports = { MAX_IMAGE_BYTES, isValidImageReference, dataImageBytes };
