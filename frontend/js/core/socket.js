let socket = null;

function connectSocket() {
    if (!auth.token || !auth.company) return;
    if (typeof io !== 'function') {
        console.warn('[Socket] Socket.IO client is unavailable');
        return;
    }
    try {
        if (socket) socket.disconnect();
        socket = io(CONFIG.SOCKET_URL, { auth: { token: auth.token } });

        socket.on('connect', () => console.log('[Socket] Connected'));
        socket.on('connect_error', (err) => console.error('[Socket] Error:', err.message));

        socket.on('withdrawal:created', (d) => ui.showToast('info', 'New Withdrawal', d.withdrawalId));
        socket.on('withdrawal:approved', (d) => ui.showToast('success', 'Approved', d.withdrawalId));
        socket.on('withdrawal:dispatched', (d) => ui.showToast('info', 'Dispatched', d.withdrawalId));
        socket.on('payment:confirmed', (d) => ui.showToast('success', 'Payment Confirmed', d.receiptId));
        socket.on('message:new', (d) => ui.showToast('info', 'New Message', d.subject));
        socket.on('notification', (d) => {
            ui.showToast('warning', d.title || 'Approval required', d.message || 'A new approval requires your attention.');
            if (typeof refreshNotificationBadges === 'function') refreshNotificationBadges();
        });
    } catch (err) {
        console.error('[Socket] Init failed:', err);
    }
}

function initSocket() {
    const ready = window.__sgpSocketClientReady || Promise.resolve(true);
    ready.then(() => connectSocket()).catch(() => connectSocket());
}

window.addEventListener('sgp:apiEndpointChanged', () => {
    if (auth?.token && auth?.company) connectSocket();
});
