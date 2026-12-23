/** Orange Money Cameroon direct merchant-payment adapter. */
const crypto = require('crypto');

function baseUrl() { return String(process.env.ORANGE_MONEY_BASE_URL || 'https://api-s1.orange.cm/omcoreapis/1.0.2').replace(/\/$/, ''); }
function configured() {
    return Boolean(process.env.ORANGE_MONEY_CLIENT_ID && process.env.ORANGE_MONEY_CLIENT_SECRET && process.env.ORANGE_MONEY_X_AUTH_TOKEN && process.env.ORANGE_MONEY_CHANNEL_MSISDN);
}
async function accessToken() {
    if (!configured()) throw { status: 503, message: 'Orange Money Cameroon credentials are not configured on the backend' };
    const tokenUrl = String(process.env.ORANGE_MONEY_TOKEN_URL || 'https://api-s1.orange.cm/token').replace(/\/$/, '');
    const basic = Buffer.from(`${process.env.ORANGE_MONEY_CLIENT_ID}:${process.env.ORANGE_MONEY_CLIENT_SECRET}`).toString('base64');
    const response = await fetch(tokenUrl, { method: 'POST', headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=client_credentials' });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.access_token) throw { status: 502, message: `Orange Money token request failed (${response.status})` };
    return data.access_token;
}
function headers(token) { return { Authorization: `Bearer ${token}`, 'X-AUTH-TOKEN': process.env.ORANGE_MONEY_X_AUTH_TOKEN, 'Content-Type': 'application/json' }; }
async function requestToPay({ amount, phoneNumber, externalId, description }) {
    const token = await accessToken();
    const init = await fetch(`${baseUrl()}/mp/init`, { method: 'POST', headers: headers(token) });
    const initData = await init.json().catch(() => ({}));
    const payToken = initData?.data?.payToken;
    if (!init.ok || !payToken) throw { status: 502, message: `Orange Money payment initialization failed (${init.status})` };
    const referenceId = String(externalId || crypto.randomUUID()).slice(0, 120);
    const body = { notifUrl: process.env.ORANGE_MONEY_NOTIFICATION_URL || '', channelUserMsisdn: process.env.ORANGE_MONEY_CHANNEL_MSISDN, amount: String(amount), subscriberMsisdn: String(phoneNumber).replace(/\s+/g, ''), orderId: referenceId, description: String(description || 'StockGuardPro subscription').slice(0, 160), payToken };
    const payment = await fetch(`${baseUrl()}/mp/pay`, { method: 'POST', headers: headers(token), body: JSON.stringify(body) });
    const paymentData = await payment.json().catch(() => ({}));
    if (!payment.ok) throw { status: 502, message: `Orange Money payment request failed (${payment.status})` };
    return { referenceId: payToken, status: 'pending', providerResponse: paymentData };
}
async function getPaymentStatus(payToken) {
    const token = await accessToken();
    const response = await fetch(`${baseUrl()}/mp/paymentstatus/${encodeURIComponent(payToken)}`, { headers: headers(token) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw { status: 502, message: `Orange Money payment status failed (${response.status})` };
    return data?.data || data;
}
module.exports = { configured, requestToPay, getPaymentStatus };
