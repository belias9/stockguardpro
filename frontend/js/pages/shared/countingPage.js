class CountingPage {
    constructor() { this.audits = []; this.audit = null; this.visibleItems = []; }

    async render(container) {
        container.innerHTML = `<div class="card"><div class="card-header"><h3><i class="fas fa-calculator"></i> Stock Counting</h3></div><div class="card-body"><p class="text-secondary">Choose a warehouse, then enter the physical count for each item.</p><div id="counting-content">${ui.loader()}</div></div></div>`;
        await this.load();
    }

    async load() {
        try {
            const result = await inventoryModeApi.list({ status: 'in_progress', limit: 100 });
            this.audits = result.audits || [];
            this.audit = null;
            if (!this.audits.length) return this.showMessage('No active inventory audit assigned to you');
            this.renderWarehouseList();
        } catch (err) { document.getElementById('counting-content').innerHTML = ui.errorState(err.message); }
    }

    showMessage(message) { document.getElementById('counting-content').innerHTML = ui.emptyState(message, 'fa-clipboard-check'); }

    renderWarehouseList() {
        const cards = this.audits.map((audit, index) => `<div class="card mb-3"><div class="card-body flex justify-between items-center gap-3"><div><h4>${utils.escapeHtml(audit.warehouse?.name || 'Warehouse')}</h4><p class="text-secondary mb-0">${utils.escapeHtml(audit.auditId)} · ${(audit.items || []).length} item(s)</p></div><button class="btn btn-primary" onclick="pageCounting.openAudit(${index})"><i class="fas fa-list"></i> Count items</button></div></div>`).join('');
        document.getElementById('counting-content').innerHTML = `<div>${cards}</div>`;
    }

    async openAudit(index) {
        const summary = this.audits[index];
        if (!summary) return;
        try {
            this.audit = (await inventoryModeApi.get(summary._id || summary.id)).audit;
            this.renderEntryPage();
        } catch (err) { ui.showToast('error', 'Could not open counting page', err.message); }
    }

    renderEntryPage() {
        this.visibleItems = this.audit.items || [];
        document.getElementById('counting-content').innerHTML = `<div class="flex justify-between items-center gap-2 mb-3"><div><h4>${utils.escapeHtml(this.audit.warehouse?.name || 'Warehouse')}</h4><p class="text-secondary mb-0">${utils.escapeHtml(this.audit.auditId)} · Enter physical quantities only</p></div><button class="btn btn-secondary" onclick="pageCounting.load()"><i class="fas fa-arrow-left"></i> Warehouses</button></div><div class="search-bar mb-3"><i class="fas fa-search"></i><input id="counting-search" type="search" placeholder="Search item name or code..." oninput="pageCounting.search(this.value)"></div><div id="counting-items"></div>`;
        this.renderItems();
    }

    search(value) {
        const query = String(value || '').trim().toLowerCase();
        this.visibleItems = (this.audit.items || []).filter(item => !query || `${item.itemName || ''} ${item.itemCode || ''}`.toLowerCase().includes(query));
        this.renderItems();
    }

    renderItems() {
        const rows = this.visibleItems.map(item => {
            const index = this.audit.items.indexOf(item);
            return `<tr><td>${utils.escapeHtml(item.itemCode || '')}</td><td>${utils.escapeHtml(item.itemName || '')}</td><td>${utils.escapeHtml(item.unit || '')}</td><td><input type="number" min="0" step="0.01" data-count-index="${index}" value="${item.actualCount ?? ''}" placeholder="Enter count"></td><td>${item.countedAt ? '<span class="status-badge success">Counted</span>' : '<span class="status-badge pending">Pending</span>'}</td></tr>`;
        }).join('');
        document.getElementById('counting-items').innerHTML = `<div class="table-container"><table><thead><tr><th>Code</th><th>Item</th><th>Unit</th><th>Physical count</th><th>Status</th></tr></thead><tbody>${rows || '<tr><td colspan="5">No matching items.</td></tr>'}</tbody></table></div><button class="btn btn-primary mt-3" onclick="pageCounting.save()"><i class="fas fa-save"></i> Save visible counts</button>`;
    }

    async save() {
        const inputs = [...document.querySelectorAll('[data-count-index]')].filter(input => input.value !== '');
        if (!inputs.length) return ui.showToast('warning', 'No counts entered', 'Enter at least one physical count.');
        try {
            for (const input of inputs) {
                const item = this.audit.items[Number(input.dataset.countIndex)];
                await inventoryModeApi.count(this.audit._id || this.audit.id, { inventoryItemId: item.inventoryItem, actualCount: Number(input.value) });
            }
            ui.showToast('success', 'Counts saved', `${inputs.length} item count(s) recorded.`);
            await this.openAudit(this.audits.findIndex(audit => String(audit._id || audit.id) === String(this.audit._id || this.audit.id)));
        } catch (err) { ui.showToast('error', 'Could not save counts', err.message); }
    }
}
const pageCounting = new CountingPage();
