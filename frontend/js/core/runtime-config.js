// Deployment-specific public configuration. No secrets belong here.
// Local development continues to use the local backend automatically.
if (!['localhost', '127.0.0.1'].includes(window.location.hostname)) {
    window.STOCKGUARD_API_URL = 'https://stockguardpro-api.onrender.com/api';
}
