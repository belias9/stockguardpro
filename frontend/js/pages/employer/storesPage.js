class StoresPage {
    constructor() { this.stores = []; this.branches = []; }

    async render(container) {
        this.inventoryLocked = await inventoryModeGuard.isLocked();
        container.innerHTML = `${inventoryModeGuard.notice(this.inventoryLocked)}<div class="card"><div class="card-header"><h3><i class="fas fa-store"></i> Stores</h3><button class="btn btn-primary" onclick="pageStores.showCreate()"><i class="fas fa-plus"></i> Add Store</button></div><div class="card-body"><p>Stores are separate stock locations from warehouses. Each store has its own inventory.</p><div id="stores-table">${ui.loader()}</div></div></div>`;
        try {
            const [stores, branches] = await Promise.all([storesApi.list({}), branchesApi.list()]);
            this.stores = stores.stores || [];
            this.branches = (branches.branches || []).filter(branch => branch.isActive);
            this.renderTable();
        } catch (error) { document.getElementById('stores-table').innerHTML = ui.errorState(error.message); }
    }

    renderTable() {
        const container = document.getElementById('stores-table');
        if (!this.stores.length) { container.innerHTML = ui.emptyState('No stores yet', 'fa-store'); return; }
        const headers = [
            { key: 'name', label: 'Store' },
            { key: 'code', label: 'Code' },
            { key: 'branch', label: 'Branch', format: value => value?.name || '-' },
            { key: 'isActive', label: 'Status', format: value => value ? 'Active' : 'Inactive' }
        ];
        const actions = [
            { icon: 'fa-boxes', title: 'View Inventory', class: 'text-success', handler: 'pageStores.inventory' },
            { icon: 'fa-edit', title: 'Edit', class: 'text-primary', handler: 'pageStores.edit' },
            { icon: 'fa-ban', title: 'Deactivate', class: 'text-danger', condition: row => row.isActive, handler: 'pageStores.deactivate' }
        ];
        container.innerHTML = inventoryModeGuard.wrap(ui.generateTable(headers, this.stores, { actions }), this.inventoryLocked);
    }

    showCreate() { this.showForm(null); }
    edit(index) { const store = this.stores[index]; if (store) this.showForm(store); }
    inventory(index) { const store = this.stores[index]; if (store) router.navigate('inventory', { storeId: store._id }); }

    showForm(store) {
        const branches = this.branches.map(branch => `<option value="${branch._id}" ${String(store?.branch?._id || store?.branch) === String(branch._id) ? 'selected' : ''}>${utils.escapeHtml(branch.name)} (${utils.escapeHtml(branch.code)})</option>`).join('');
        const content = `<div class="form-group"><label>Store name *</label><input id="store-name" value="${utils.escapeHtml(store?.name || '')}" required></div><div class="form-group"><label>Code (automatic if blank)</label><input id="store-code" value="${utils.escapeHtml(store?.code || '')}"></div><div class="form-group"><label>Branch *</label><select id="store-branch" required>${branches}</select></div><div class="form-group"><label>City</label><input id="store-city" value="${utils.escapeHtml(store?.address?.city || '')}"></div>`;
        const footer = `<button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button><button class="btn btn-primary" onclick="pageStores.save('${store?._id || ''}')">Save Store</button>`;
        ui.showModal(store ? 'Edit Store' : 'New Store', content, footer);
    }

    async save(id) {
        const data = { name: document.getElementById('store-name').value.trim(), code: document.getElementById('store-code').value.trim(), branchId: document.getElementById('store-branch').value, address: { city: document.getElementById('store-city').value.trim() } };
        try {
            if (id) await storesApi.update(id, data); else await storesApi.create(data);
            ui.closeModal(); ui.showToast('success', 'Saved', 'Store details saved');
            const result = await storesApi.list({}); this.stores = result.stores || []; this.renderTable();
        } catch (error) { ui.showToast('error', 'Could not save store', error.message); }
    }

    deactivate(index) {
        const store = this.stores[index]; if (!store) return;
        ui.confirm('Deactivate store', `Deactivate ${store.name}? Stock must be moved first.`, async () => {
            try { await storesApi.deactivate(store._id); const result = await storesApi.list({}); this.stores = result.stores || []; this.renderTable(); }
            catch (error) { ui.showToast('error', 'Could not deactivate', error.message); }
        });
    }
}
const pageStores = new StoresPage();
