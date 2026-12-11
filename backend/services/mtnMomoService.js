const crypto = require('crypto');

function configured() {
    return Boolean(process.env.MTN_MOMO_SUBSCRIPTION_KEY && process.env.MTN_MOMO_API_USER && process.env.MTN_MOMO_API_KEY);
}

function baseUrl() { return String(process.env.MTN_MOMO_BASE_URL || 'https://sandbox.momodeveloper.mtn.com').replace(/\/$/, ''); }

async function accessToken() {
    if (!configured()) throw { status: 503, message: 'MTN Mobile Money sandbox credentials are not configured' };
    const basic = Buffer.from(`${process.env.MTN_MOMO_API_USER}:${process.env.MTN_MOMO_API_KEY}`).toString('base64');
    const response = await fetch(`${baseUrl()}/collection/token/`, { method: 'POST', headers: { Authorization: `Basic ${basic}`, 'Ocp-Apim-Subscription-Key': process.env.MTN_MOMO_SUBSCRIPTION_KEY, 'X-Target-Environment': process.env.MTN_MOMO_TARGET_ENVIRONMENT || 'sandbox' } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.access_token) throw { status: 502, message: `MTN token request failed (${response.status})` };
    return data.access_token;
}

async function requestToPay({ amount, phoneNumber, externalId, payerMessage, payeeNote }) {
    const referenceId = crypto.randomUUID();
    const token = await accessToken();
    const response = await fetch(`${baseUrl()}/collection/v1_0/requesttopay`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Ocp-Apim-Subscription-Key': process.env.MTN_MOMO_SUBSCRIPTION_KEY, 'X-Target-Environment': process.env.MTN_MOMO_TARGET_ENVIRONMENT || 'sandbox', 'X-Reference-Id': referenceId, 'X-Callback-Url': process.env.MTN_MOMO_CALLBACK_URL || '', 'Content-Type': 'application/json' }, body: JSON.stringify({ amount: String(amount), currency: 'XAF', externalId: String(externalId), payer: { partyIdType: 'MSISDN', partyId: String(phoneNumber).replace(/\s+/g, '') }, payerMessage: String(payerMessage || 'StockGuardPro subscription').slice(0, 160), payeeNote: String(payeeNote || 'StockGuardPro subscription').slice(0, 160) }) });
    if (response.status !== 202) throw { status: 502, message: `MTN payment request failed (${response.status})` };
    return { referenceId, status: 'pending' };
}

async function getPaymentStatus(referenceId) {
    const token = await accessToken();
    const response = await fetch(`${baseUrl()}/collection/v1_0/requesttopay/${encodeURIComponent(referenceId)}`, { headers: { Authorization: `Bearer ${token}`, 'Ocp-Apim-Subscription-Key': process.env.MTN_MOMO_SUBSCRIPTION_KEY, 'X-Target-Environment': process.env.MTN_MOMO_TARGET_ENVIRONMENT || 'sandbox' } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw { status: 502, message: `MTN payment status failed (${response.status})` };
    return data;
}

module.exports = { configured, requestToPay, getPaymentStatus };
