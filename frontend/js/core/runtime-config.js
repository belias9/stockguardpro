// Deployment-specific public configuration. No secrets belong here.
// Keep private-LAN installations on their local backend instead of applying
// the cloud failover endpoints to a branch server address.
const runtimeHost = window.location.hostname;
const isPrivateLanHost = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(runtimeHost)
    || runtimeHost.endsWith('.local');
const isLocalRuntime = ['localhost', '127.0.0.1'].includes(runtimeHost)
    || isPrivateLanHost
    || window.location.port === '5000';

if (!isLocalRuntime) {
    // Railway is primary; Render is used when the primary API cannot be reached.
    // These are public endpoints only. Never place credentials in this file.
    window.STOCKGUARD_API_URL = 'https://stockguardpro-production.up.railway.app/api';
    window.STOCKGUARD_API_FALLBACK_URL = 'https://stockguardpro-api.onrender.com/api';
}
