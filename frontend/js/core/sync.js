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
            const issues = (this.status.stats?.conflicts || 0) + (this.status.stats?.failed || 0);
            badge.title = issues ? `${this.status.stats?.conflicts || 0} conflict(s), ${this.status.stats?.failed || 0} failed item(s) need review` : 'Cloud connection unavailable';
            badge.onclick = issues ? () => this.reviewConflicts() : null;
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
            this.failedItems = (response.items || []).filter(item => item.status === 'failed');
            if (!conflicts.length) {
                if (this.failedItems.length) { this.showFailedQueue(); return; }
                if (window.ui?.showToast) ui.showToast('info', 'Sync', 'No unresolved conflicts or failed items found.');
                return;
            }
            this.conflictItems = conflicts;
            this.showConflictReview(0);
        } catch (err) { if (window.ui?.showToast) ui.showToast('error', 'Sync review failed', err.message); }
    },

    showFailedQueue() {
        const items = this.failedItems || [];
        if (!items.length) return;
        const rows = items.map(item => `<details class="border p-2 mb-2"><summary>${utils.escapeHtml(item.action)} ${utils.escapeHtml(item.entityType)} · ${utils.escapeHtml(String(item.entityId))} · ${Number(item.attempts)||0} attempt(s)</summary><p class="text-sm">${utils.escapeHtml(item.error || 'No error detail')}</p><details><summary>Local payload</summary><pre style="max-height:180px;overflow:auto">${utils.escapeHtml(JSON.stringify(item.payload ?? {},null,2).slice(0,6000))}</pre></details></details>`).join('');
        ui.showModal('Failed sync items', `<p>${items.length} failed local change(s) are retained in the queue. Retry sends the same payload again; it does not resolve conflicts or remove the audit record.</p>${rows}<p class="alert alert-warning">Retry only after confirming connectivity and that these operations are safe to send. Server-side idempotency protects duplicate queue delivery where supported.</p>`, '<button class="btn btn-secondary" onclick="ui.closeModal()">Close</button><button class="btn btn-primary" onclick="syncManager.retryFailedQueue()">Retry failed items</button>');
    },

    async retryFailedQueue() {
        try {
            const result = await api.post('/sync/retry', {});
            if (window.ui?.showToast) ui.showToast('info', 'Sync retry completed', `${result.success || 0} synced · ${result.failed || 0} failed · ${result.conflicts || 0} conflicts`);
            ui.closeModal();
            await this.fetchStatus();
        } catch (err) { if (window.ui?.showToast) ui.showToast('error', 'Retry failed', err.message); }
    },

    showConflictReview(index) {
        const item = this.conflictItems?.[index];
        if (!item) return;
        this.selectedConflictIndex = index;
        const payload = JSON.stringify(item.payload ?? {}, null, 2).slice(0, 8000);
        const options = this.conflictItems.map((row, i) => `<option value="${i}" ${i === index ? 'selected' : ''}>${utils.escapeHtml(row.entityType)} · ${utils.escapeHtml(row.action)} · ${utils.escapeHtml(String(row.entityId))} · ${new Date(row.createdAt).toLocaleString()}</option>`).join('');
        const content = `<p class="text-sm text-secondary">${index + 1} of ${this.conflictItems.length} unresolved sync conflicts. This review records a decision and retains the local payload for recovery.</p><label class="block mb-2">Conflict<select id="sync-conflict-select" onchange="syncManager.showConflictReview(Number(this.value))">${options}</select></label><div class="grid grid-cols-1 md:grid-cols-2 gap-2"><div><strong>Action</strong><p>${utils.escapeHtml(item.action)} ${utils.escapeHtml(item.entityType)} · ${utils.escapeHtml(String(item.entityId))}</p><strong>Attempts</strong><p>${Number(item.attempts) || 0}</p></div><div><strong>Conflict reason</strong><p>${utils.escapeHtml(item.conflictReason || item.error || 'No server reason provided')}</p><strong>Local created</strong><p>${utils.escapeHtml(new Date(item.createdAt).toLocaleString())}</p></div></div><details><summary>Local payload snapshot</summary><pre style="max-height:240px;overflow:auto">${utils.escapeHtml(payload)}</pre></details><label class="block mt-2">Review notes<textarea id="sync-conflict-note" maxlength="1000" placeholder="Record what was checked and any follow-up required"></textarea></label><p class="alert alert-warning">Choosing a resolution records the review and stops automatic retries. It does not overwrite server data or replay this local payload.</p>`;
        const footer = `<button class="btn btn-secondary" onclick="ui.closeModal()">Close</button><button class="btn btn-secondary" onclick="syncManager.resolveConflictReview('keep_server')">Apply server copy</button><button class="btn btn-secondary" onclick="syncManager.resolveConflictReview('accept_local')">Retry local copy</button><button class="btn btn-danger" onclick="syncManager.resolveConflictReview('dismiss')">Dismiss without applying</button>`;
        ui.showModal('Review sync conflict', content, footer);
    },

    async resolveConflictReview(resolution) {
        const item = this.conflictItems?.[this.selectedConflictIndex];
        if (!item) return;
        if (!window.confirm(resolution === 'accept_local' ? 'Retry the local payload against the cloud now?' : resolution === 'keep_server' ? 'Apply the retained server copy to this local record?' : 'Dismiss this conflict without applying either version?')) return;
        try {
            const note = document.getElementById('sync-conflict-note')?.value || '';
            await api.post('/sync/resolve', { id: item._id, resolution, note });
            this.conflictItems.splice(this.selectedConflictIndex, 1);
            if (this.conflictItems.length) this.showConflictReview(Math.min(this.selectedConflictIndex, this.conflictItems.length - 1));
            else { ui.closeModal(); this.conflictItems = []; if (this.failedItems?.length) this.showFailedQueue(); }
            if (window.ui?.showToast) ui.showToast('success', 'Sync conflict reviewed', 'The resolution and note were retained in the audit trail.');
            await this.fetchStatus();
        } catch (err) { if (window.ui?.showToast) ui.showToast('error', 'Sync review failed', err.message); }
    },

    start() {
        if (this._interval) return;
        this.fetchStatus();
        api.flushOfflineQueue?.().catch(() => {});
        window.addEventListener('stockguardpro:offline-queued', () => this.updateUI());
        window.addEventListener('stockguardpro:offline-flushed', () => this.fetchStatus());
        this._interval = setInterval(() => this.fetchStatus(), 30000);
    },

    stop() {
        if (this._interval) clearInterval(this._interval);
        this._interval = null;
    }
};
