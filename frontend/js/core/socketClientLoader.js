// Load Socket.IO from the primary backend, with Railway as a fallback if the
// primary origin is unavailable before the application has initialized.
window.__sgpSocketClientReady = new Promise(resolve => {
    const load = (origin, fallbackOrigin = '') => {
        if (!origin) return resolve(false);
        const script = document.createElement('script');
        script.src = `${origin}/socket.io/socket.io.js`;
        script.onload = () => resolve(true);
        script.onerror = () => {
            if (fallbackOrigin && typeof CONFIG?.activateApiEndpoint === 'function') {
                CONFIG.activateApiEndpoint(`${fallbackOrigin}/api`, 'primary Socket.IO client unavailable');
                return load(fallbackOrigin);
            }
            resolve(false);
        };
        document.head.appendChild(script);
    };

    if (typeof CONFIG !== 'undefined' && CONFIG.SOCKET_URL) {
        load(CONFIG.SOCKET_URL, CONFIG.FALLBACK_API_BASE_URL?.replace(/\/api\/?$/i, ''));
    } else {
        resolve(false);
    }
});
