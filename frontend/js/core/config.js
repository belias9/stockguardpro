const isLocalFrontend = ['localhost', '127.0.0.1'].includes(window.location.hostname);
const frontendDevPorts = new Set(['3000', '4173', '5173', '5500', '5501', '8080', '8081']);
const configuredApiUrl = String(window.STOCKGUARD_API_URL || '').trim().replace(/\/+$/, '');
const configuredFallbackApiUrl = String(window.STOCKGUARD_API_FALLBACK_URL || '').trim().replace(/\/+$/, '');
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
const fallbackApiBaseUrl = configuredFallbackApiUrl
    ? (configuredFallbackApiUrl.endsWith('/api') ? configuredFallbackApiUrl : `${configuredFallbackApiUrl}/api`)
    : '';

const apiOrigin = value => String(value || '').replace(/\/api\/?$/i, '');

function activateApiEndpoint(endpoint, reason = 'failover') {
    if (!endpoint) return;
    CONFIG.API_BASE_URL = endpoint;
    CONFIG.SOCKET_URL = apiOrigin(endpoint);
    window.STOCKGUARD_API_URL = endpoint;
    window.dispatchEvent(new CustomEvent('sgp:apiEndpointChanged', {
        detail: { endpoint, reason }
    }));
    console.warn(`[StockGuardPro] API endpoint switched to ${endpoint} (${reason})`);
}

const CONFIG = {
    // The frontend dev server (including access over a LAN IP) does not proxy
    // API requests. Point it directly at the backend instead of requesting
    // /api from the static frontend server, which returns index.html.
    API_BASE_URL: apiBaseUrl,
    SOCKET_URL: backendOrigin,
    PRIMARY_API_BASE_URL: apiBaseUrl,
    FALLBACK_API_BASE_URL: fallbackApiBaseUrl,
    activateApiEndpoint,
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

// Retry safe, read-only requests against Railway when Render cannot be reached.
// Mutating requests are not automatically replayed, avoiding duplicate writes
// when the primary server may have received a request before the connection failed.
const nativeFetch = window.fetch.bind(window);
window.fetch = async (input, init = {}) => {
    const method = String(init.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const requestUrl = typeof input === 'string' ? input : input?.url || '';
    const isApiRequest = Boolean(CONFIG.PRIMARY_API_BASE_URL &&
        (requestUrl.startsWith(CONFIG.PRIMARY_API_BASE_URL) ||
         requestUrl.startsWith(CONFIG.FALLBACK_API_BASE_URL)));
    const canRetry = isApiRequest && ['GET', 'HEAD', 'OPTIONS'].includes(method) && CONFIG.FALLBACK_API_BASE_URL;
    const rewriteUrl = endpoint => {
        if (!endpoint || !requestUrl) return requestUrl;
        if (requestUrl.startsWith(CONFIG.PRIMARY_API_BASE_URL)) {
            return `${endpoint}${requestUrl.slice(CONFIG.PRIMARY_API_BASE_URL.length)}`;
        }
        if (requestUrl.startsWith(CONFIG.FALLBACK_API_BASE_URL)) {
            return `${endpoint}${requestUrl.slice(CONFIG.FALLBACK_API_BASE_URL.length)}`;
        }
        return requestUrl;
    };

    try {
        const response = await nativeFetch(input, init);
        if (canRetry && CONFIG.API_BASE_URL === CONFIG.PRIMARY_API_BASE_URL && [502, 503, 504].includes(response.status)) {
            activateApiEndpoint(CONFIG.FALLBACK_API_BASE_URL, `primary returned ${response.status}`);
            return await nativeFetch(rewriteUrl(CONFIG.FALLBACK_API_BASE_URL), init);
        }
        return response;
    } catch (error) {
        if (canRetry && CONFIG.API_BASE_URL === CONFIG.PRIMARY_API_BASE_URL) {
            activateApiEndpoint(CONFIG.FALLBACK_API_BASE_URL, 'primary network failure');
            return nativeFetch(rewriteUrl(CONFIG.FALLBACK_API_BASE_URL), init);
        }
        if (isApiRequest && CONFIG.API_BASE_URL === CONFIG.PRIMARY_API_BASE_URL && CONFIG.FALLBACK_API_BASE_URL) {
            // Do not replay a write automatically, but route subsequent requests
            // to Railway so the user can retry safely.
            activateApiEndpoint(CONFIG.FALLBACK_API_BASE_URL, 'primary request failure');
        }
        if (isApiRequest && CONFIG.API_BASE_URL === CONFIG.FALLBACK_API_BASE_URL) {
            activateApiEndpoint(CONFIG.PRIMARY_API_BASE_URL, 'fallback network failure');
        }
        throw error;
    }
};
