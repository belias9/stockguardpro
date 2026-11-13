class ArchivePage {
    constructor() { this.records = []; this.policy = null; this.status = null; this.page = 1; }

    async render(container) {
        container.innerHTML = `
            <div class="card mb-4"><div class="card-header"><h3><i class="fas fa-archive"></i> Historical Archive</h3></div>
                <div class="card-body"><div id="archive-summary">${ui.loader()}</div></div></div>
            <div class="card mb-4"><div class="card-header"><h3>Retention Settings</h3></div>
                <div class="card-body"><div id="archive-policy">${ui.loader()}</div></div></div>
            <div class="card"><div class="card-header"><h3>Search Archived Records</h3></div><div class="card-body">
                <div class="grid-4 gap-2 mb-3">
                    <div class="form-group"><label>Record type</label><input id="ar-type" placeholder="receipts, attendance…"></div>
                    <div class="form-group"><label>Reference</label><input id="ar-reference"></div>
                    <div class="form-group"><label>Customer / supplier</label><input id="ar-search"></div>
                    <div class="form-group"><label>From / to</label><div class="grid-2"><input type="date" id="ar-start"><input type="date" id="ar-end"></div></div>
                </div>
                <div class="flex gap-2 mb-3"><button class="btn btn-primary" onclick="pageArchive.search(1)">Search</button><button class="btn btn-secondary" onclick="pageArchive.exportPage()">Export results on this page</button></div>
                <div id="archive-results">Search archived business records by type, reference, party, or date.</div>
                <div id="archive-pagination" class="mt-3"></div>
            </div></div>`;
        await Promise.all([this.loadStatus(), this.loadPolicy()]);
    }

    async loadStatus() {
        try {
            this.status = await archiveApi.status();
            document.getElementById('archive-summary').innerHTML = `<p><strong>${this.status.totalArchived || 0}</strong> archived records · <strong>${this.status.retrievalCount || 0}</strong> retrievals</p>
                <div class="table-responsive"><table class="table"><thead><tr><th>Category</th><th>Archived</th><th>Last scan</th><th>Status</th></tr></thead><tbody>${(this.status.jobs || []).map(job => `<tr><td>${utils.escapeHtml(job.sourceCollection)}</td><td>${this.status.categories?.find(c => c.type === job.sourceCollection)?.count || 0}</td><td>${job.lastCompletedAt ? ui.formatDate(job.lastCompletedAt) : 'Not completed'}</td><td>${job.lastError ? `<span class="text-danger">${utils.escapeHtml(job.lastError)}</span>` : 'Ready'}</td></tr>`).join('')}</tbody></table></div>`;
        } catch (error) { document.getElementById('archive-summary').innerHTML = ui.errorState(error.message); }
    }

    async loadPolicy() {
        try {
            const res = await archiveApi.policy(); this.policy = res.policy;
            document.getElementById('archive-policy').innerHTML = `<div class="grid-4 gap-2">
                <div class="form-group"><label>Active operational days</label><input type="number" id="ar-active-days" min="1" value="${this.policy.activeOperationalDays}"></div>
                <div class="form-group"><label>Historical archive days</label><input type="number" id="ar-archive-days" min="1" value="${this.policy.archiveDays}"></div>
                <div class="form-group"><label>Backup retention days</label><input type="number" id="ar-backup-days" min="1" value="${this.policy.backupRetentionDays}"></div>
                <div class="form-group"><label>Archive schedule</label><select id="ar-schedule">${['daily','weekly','monthly'].map(x => `<option value="${x}" ${this.policy.schedule === x ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
            </div><label class="mb-3"><input type="checkbox" id="ar-enabled" ${this.policy.archiveEnabled ? 'checked' : ''}> Enable automatic archive eligibility scans</label>
            <button class="btn btn-primary" onclick="pageArchive.savePolicy()">Save retention settings</button>`;
        } catch (error) { document.getElementById('archive-policy').innerHTML = ui.errorState(error.message); }
    }

    async savePolicy() {
        try {
            await archiveApi.updatePolicy({ activeOperationalDays: Number(document.getElementById('ar-active-days').value), archiveDays: Number(document.getElementById('ar-archive-days').value), backupRetentionDays: Number(document.getElementById('ar-backup-days').value), schedule: document.getElementById('ar-schedule').value, archiveEnabled: document.getElementById('ar-enabled').checked });
            ui.showToast('success', 'Saved', 'Retention settings updated'); await this.loadPolicy();
        } catch (error) { ui.showToast('error', 'Could not save settings', error.message); }
    }

    async search(page = 1) {
        this.page = page;
        const params = { page, limit: 25, type: document.getElementById('ar-type').value.trim(), reference: document.getElementById('ar-reference').value.trim(), search: document.getElementById('ar-search').value.trim(), startDate: document.getElementById('ar-start').value, endDate: document.getElementById('ar-end').value };
        try {
            const result = await archiveApi.search(params); this.records = result.records || [];
            const container = document.getElementById('archive-results');
            if (!this.records.length) { container.innerHTML = ui.emptyState('No archived records match these filters', 'fa-archive'); return; }
            container.innerHTML = ui.generateTable([{ key: 'recordType', label: 'Type' }, { key: 'originalId', label: 'Original ID' }, { key: 'transactionDate', label: 'Transaction date', format: v => v ? ui.formatDate(v) : '-' }, { key: 'archivedAt', label: 'Archived', format: v => ui.formatDate(v) }, { key: 'retrievalCount', label: 'Retrieved' }], this.records, { actions: [{ icon: 'fa-eye', title: 'Retrieve archived record', class: 'text-primary', handler: 'pageArchive.retrieve' }] });
            document.getElementById('archive-pagination').innerHTML = result.pages > 1 ? `<button class="btn btn-secondary" ${page <= 1 ? 'disabled' : ''} onclick="pageArchive.search(${page - 1})">Previous</button> <span>Page ${page} of ${result.pages}</span> <button class="btn btn-secondary" ${page >= result.pages ? 'disabled' : ''} onclick="pageArchive.search(${page + 1})">Next</button>` : '';
        } catch (error) { document.getElementById('archive-results').innerHTML = ui.errorState(error.message); }
    }

    async retrieve(index) {
        const record = this.records[index]; if (!record) return;
        try {
            const result = await archiveApi.retrieve(record._id);
            const json = JSON.stringify(result.record.payload, null, 2);
            const body = `<p><strong>Archived ${utils.escapeHtml(record.recordType)}</strong> · original ID ${utils.escapeHtml(record.originalId)}</p><pre style="max-height:55vh;overflow:auto;white-space:pre-wrap">${utils.escapeHtml(json)}</pre>`;
            const footer = `<button class="btn btn-secondary" onclick="ui.closeModal()">Close</button><button class="btn btn-primary" onclick="pageArchive.download('${record._id}')">Download JSON</button>`;
            ui.showModal('Archived Record', body, footer);
            this.lastRetrieved = result.record;
            this.loadStatus();
        } catch (error) { ui.showToast('error', 'Could not retrieve record', error.message); }
    }

    download(id) {
        const record = this.lastRetrieved;
        if (!record || String(record._id) !== String(id)) return;
        const blob = new Blob([JSON.stringify(record, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob); const link = document.createElement('a');
        link.href = url; link.download = `archive-${record.recordType}-${record.originalId}.json`; link.click(); URL.revokeObjectURL(url);
    }

    exportPage() {
        if (!this.records.length) { ui.showToast('info', 'No results', 'Search before exporting'); return; }
        const blob = new Blob([JSON.stringify(this.records, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob); const link = document.createElement('a');
        link.href = url; link.download = `stockguardpro-archive-page-${this.page}.json`; link.click(); URL.revokeObjectURL(url);
    }
}
const pageArchive = new ArchivePage();
