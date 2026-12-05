/**
 * Frontend Sync Status
 * Polls server for offline/online + queue status.
 */
const syncManager = {
    status: { online: true, mode: 'cloud', stats: { pending: 0, failed: 0 } },

    async fetchStatus() {
        try {
            const res = await api.get('/sync/status');
            this.status = res;
            this.updateUI();
        } catch (err) {
            this.status.online = false;
            this.updateUI();
        }
    },

    updateUI() {
        const badge = document.getElementById('sync-badge');
        if (!badge) return;

        if (this.status.mode !== 'local') {
            badge.classList.add('hidden');
            return;
        }

        badge.classList.remove('hidden');
        if (!this.status.online) {
            badge.className = 'sync-badge offline';
            badge.innerHTML = '<i class="fas fa-wifi"></i> Offline';
        } else if ((this.status.stats?.conflicts || 0) + (this.status.stats?.failed || 0) > 0) {
            const issues = (this.status.stats?.conflicts || 0) + (this.status.stats?.failed || 0);
            badge.className = 'sync-badge error';
            badge.title = `${this.status.stats?.conflicts || 0} conflict(s), ${this.status.stats?.failed || 0} failed item(s) need administrator review`;
            badge.innerHTML = `<i class="fas fa-triangle-exclamation"></i> ${issues} sync issue${issues === 1 ? '' : 's'}`;
            badge.onclick = () => this.reviewConflicts();
        } else if (this.status.stats?.pending > 0) {
            badge.className = 'sync-badge pending';
            badge.removeAttribute('title');
            badge.innerHTML = `<i class="fas fa-sync"></i> ${this.status.stats.pending} pending`;
        } else {
            badge.className = 'sync-badge online';
            badge.removeAttribute('title');
            badge.innerHTML = '<i class="fas fa-check-circle"></i> Synced';
            badge.onclick = null;
        }
    },

    async reviewConflicts() {
        try {
            const response = await api.get('/sync/queue');
            const conflicts = (response.items || []).filter(item => item.status === 'conflict');
            if (!conflicts.length) { if (window.ui?.showToast) ui.showToast('info', 'Sync', 'No unresolved conflicts found.'); return; }
            const item = conflicts[0];
            const action = window.prompt(`Conflict for ${item.entityType} ${item.entityId}. Type accept_local, keep_server, or dismiss.`, 'keep_server');
            if (!action) return;
            if (!['accept_local', 'keep_server', 'dismiss'].includes(action)) { if (window.ui?.showToast) ui.showToast('error', 'Sync', 'Choose accept_local, keep_server, or dismiss.'); return; }
            const note = window.prompt('Optional review note:', '') || '';
            await api.post('/sync/resolve', { id: item._id, resolution: action, note });
            if (window.ui?.showToast) ui.showToast('success', 'Sync conflict reviewed', 'The conflict was retained in the audit trail.');
            await this.fetchStatus();
        } catch (err) { if (window.ui?.showToast) ui.showToast('error', 'Sync review failed', err.message); }
    },

    start() {
        if (this._interval) return;
        this.fetchStatus();
        this._interval = setInterval(() => this.fetchStatus(), 30000);
    },

    stop() {
        if (this._interval) clearInterval(this._interval);
        this._interval = null;
    }
};
