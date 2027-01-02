class ApiError extends Error {
    constructor(message, status, fields = {}) {
        super(message);
        this.status = status;
        this.fields = fields;
    }
}

class ApiClient {
    constructor(baseURL) { this.baseURL = baseURL; }

    async openOfflineQueue() {
        if (!('indexedDB' in window)) return null;
        return new Promise((resolve, reject) => {
            const request = indexedDB.open('stockguardpro-offline', 1);
            request.onupgradeneeded = () => {
                const db = request.result;
                if (!db.objectStoreNames.contains('requests')) {
                    const store = db.createObjectStore('requests', { keyPath: 'id' });
                    store.createIndex('createdAt', 'createdAt');
                    store.createIndex('owner', 'owner');
                }
            };
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    async enqueueOffline(endpoint, options, owner) {
        const db = await this.openOfflineQueue();
        if (!db) return null;
        const item = { id: window.crypto?.randomUUID ? window.crypto.randomUUID() : `offline-${Date.now()}-${Math.random()}`, owner, endpoint, method: (options.method || 'POST').toUpperCase(), body: options.body ?? null, branchId: auth.selectedBranch?.id || '', createdAt: new Date().toISOString(), attempts: 0 };
        await new Promise((resolve, reject) => { const tx = db.transaction('requests', 'readwrite'); tx.objectStore('requests').put(item); tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); });
        window.dispatchEvent(new CustomEvent('stockguardpro:offline-queued', { detail: item }));
        return item;
    }

    async flushOfflineQueue() {
        const db = await this.openOfflineQueue();
        if (!db || !auth.token || !navigator.onLine) return { skipped: true };
        const owner = `${auth.user?.company || ''}:${auth.user?._id || auth.user?.id || ''}`;
        const items = await new Promise((resolve, reject) => { const tx = db.transaction('requests', 'readonly'); const request = tx.objectStore('requests').index('createdAt').getAll(); request.onsuccess = () => resolve(request.result || []); request.onerror = () => reject(request.error); });
        let sent = 0, retained = 0, conflicts = 0;
        for (const item of items.filter(row => row.owner === owner)) {
            try {
                await this.request(item.endpoint, { method: item.method, body: item.body, headers: item.branchId ? { 'X-Branch-Id': item.branchId } : {}, skipOfflineQueue: true });
                await new Promise((resolve, reject) => { const tx = db.transaction('requests', 'readwrite'); tx.objectStore('requests').delete(item.id); tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); });
                sent++;
            } catch (err) {
                retained++;
                if (err.status >= 400 && err.status < 500 && err.status !== 429) conflicts++;
                if (err.status === 0 || err.status === 429 || err.status >= 500) break;
            }
        }
        window.dispatchEvent(new CustomEvent('stockguardpro:offline-flushed', { detail: { sent, retained, conflicts } }));
        return { sent, retained, conflicts };
    }

    async request(endpoint, options = {}) {
        const method = (options.method || 'GET').toUpperCase();
        const url = `${this.baseURL}${endpoint}`;

        const localDeviceId = localStorage.getItem('sgp_local_device_id') || (window.crypto?.randomUUID ? window.crypto.randomUUID() : `device-${Date.now()}-${Math.random().toString(36).slice(2)}`);
        localStorage.setItem('sgp_local_device_id', localDeviceId);
        const headers = {
            'Content-Type': 'application/json',
            ...(auth.token ? { 'Authorization': `Bearer ${auth.token}` } : {}),
            ...(auth.selectedBranch ? { 'X-Branch-Id': auth.selectedBranch.id } : {}),
            'X-Device-ID': localDeviceId,
            ...options.headers
        };

        const config = { method, credentials: 'include', headers, body: options.body ? JSON.stringify(options.body) : undefined };

        try {
            const res = await fetch(url, config);
            const data = await res.json().catch(() => ({}));

            if (res.status === 428 && ['REAUTH_REQUIRED', 'REPORT_ACCOUNTING_PASSWORD_REQUIRED'].includes(data.code) && !options.skipReauth) {
                auth.sensitiveReauthToken = null;
                const section = endpoint.startsWith('/accounting') ? 'accounting' : 'reports';
                const granted = await auth.ensureSensitiveAccess(section);
                if (granted) return this.request(endpoint, { ...options, skipReauth: true });
            }

            if (res.status === 401) {
                const refreshed = await auth.refreshAccessToken();
                if (refreshed) return this.request(endpoint, options);
                auth.logout();
                throw new ApiError('Session expired', 401);
            }

            if (!res.ok) {
                throw new ApiError(data.error || data.message || 'Request failed', res.status, data.errors || {});
            }

            return data;
        } catch (err) {
            if (err instanceof ApiError && ![0, 502, 503, 504].includes(err.status)) throw err;
            if (!options.skipOfflineQueue && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && auth.token && !/^\/(auth|sync)\b/.test(endpoint)) {
                const owner = `${auth.user?.company || ''}:${auth.user?._id || auth.user?.id || ''}`;
                const queued = await this.enqueueOffline(endpoint, options, owner).catch(() => null);
                if (queued) return { success: true, queuedOffline: true, offlineQueueId: queued.id, message: 'Saved on this device and queued for the local server.' };
            }
            throw new ApiError('Network error. Check your connection.', 0);
        }
    }

    get(url) { return this.request(url, { method: 'GET' }); }
    post(url, body) { return this.request(url, { method: 'POST', body }); }
    put(url, body) { return this.request(url, { method: 'PUT', body }); }
    patch(url, body) { return this.request(url, { method: 'PATCH', body }); }
    del(url, body) { return this.request(url, { method: 'DELETE', body }); }
}

function qs(params = {}) {
    const parts = [];
    for (const k in params) {
        if (params[k] !== undefined && params[k] !== null && params[k] !== '') {
            parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(params[k])}`);
        }
    }
    return parts.join('&');
}

const api = new ApiClient(CONFIG.API_BASE_URL);
window.addEventListener('online', () => api.flushOfflineQueue().catch(() => {}));
document.addEventListener('visibilitychange', () => { if (!document.hidden) api.flushOfflineQueue().catch(() => {}); });
