const isLocalFrontend = ['localhost', '127.0.0.1'].includes(window.location.hostname);
const frontendDevPorts = new Set(['3000', '4173', '5173', '5500', '5501', '8080', '8081']);
const configuredApiUrl = String(window.STOCKGUARD_API_URL || '').trim().replace(/\/+$/, '');
// Any non-dev-server page is served by the backend itself, including
// localhost:5107 and a LAN address such as 192.168.1.20:5000. Only known
// frontend development ports need a separate API origin.
const usesUnifiedBackend = !frontendDevPorts.has(window.location.port);
const backendOrigin = configuredApiUrl
    ? configuredApiUrl.replace(/\/api$/i, '')
    : (usesUnifiedBackend ? window.location.origin : `${window.location.protocol}//${window.location.hostname}:5000`);
const apiBaseUrl = configuredApiUrl
    ? (configuredApiUrl.endsWith('/api') ? configuredApiUrl : `${configuredApiUrl}/api`)
    : `${backendOrigin}/api`;

const CONFIG = {
    // The frontend dev server (including access over a LAN IP) does not proxy
    // API requests. Point it directly at the backend instead of requesting
    // /api from the static frontend server, which returns index.html.
    API_BASE_URL: apiBaseUrl,
    SOCKET_URL: backendOrigin,
    APP_VERSION: '1.0.0',
    // Core ERP release defaults. The backend is the authoritative gate;
    // these values prevent disabled modules from appearing in the UI.
    FEATURES: { AI: false, WHATSAPP: false, PAYMENT: false },

    CURRENCY: 'XAF',
    CURRENCY_SYMBOL: 'XAF ',

    STORAGE_KEYS: {
        TOKEN: 'sgp_token',
        REFRESH_TOKEN: 'sgp_refresh_token',
        USER: 'sgp_user',
        COMPANY: 'sgp_company',
        SELECTED_BRANCH: 'sgp_selected_branch'
    }
};
