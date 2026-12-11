class InventoryBrowsePage {
    constructor() { this.items = []; this.inventoryLocked = false; }

    async render(container) {
        container.innerHTML = `
            <div class="card">
                <div class="card-header"><h3><i class="fas fa-boxes"></i> Browse Inventory</h3></div>
                <div class="card-body">
                    <div class="search-bar mb-3">
                        <i class="fas fa-search"></i>
                        <input type="search" placeholder="Search..." oninput="pageInventoryBrowse.search(this.value)">
                    </div>
                    <div id="inventory-mode-notice"></div><div id="br-table">${ui.loader()}</div>
                </div>
            </div>`;
        await this.load();
    }

    async load() {
        try {
            if (auth.user?.role !== 'employer' && !(auth.user?.activeRoles || []).includes('manager')) {
                const audits = (await inventoryModeApi.list({})).audits || [];
                this.inventoryLocked = audits.some(audit => audit.status === 'in_progress');
                if (this.inventoryLocked) document.getElementById('inventory-mode-notice').innerHTML = '<div class="status-badge pending mb-3"><i class="fas fa-eye-slash"></i> Inventory mode is active. Stock quantities are temporarily hidden while counting is in progress. Sales, dispatch and transfers remain available.</div>';
            }
            const res = await inventoryApi.list({ limit: 200 });
            this.items = res.items || []; this.grouped = !!res.grouped;
            this.renderTable();
        } catch (err) { document.getElementById('br-table').innerHTML = ui.errorState(err.message); }
    }

    search(q) {
        clearTimeout(this._t);
        this._t = setTimeout(async () => {
            try { const res = await inventoryApi.list({ search: q, limit: 200 }); this.items = res.items || []; this.grouped = !!res.grouped; this.renderTable(); } catch {}
        }, 300);
    }

    renderTable() {
        const c = document.getElementById('br-table');
        if (!this.items.length) { c.innerHTML = ui.emptyState('No items', 'fa-box-open'); return; }
        const role = auth.user.role;
        const active = auth.user.activeRoles || [];
        const seesCost = role === 'employer' || active.includes('manager') || (active.includes('stock') && auth.user.isMainStock);
        const headers = [
            { key: 'images', label: 'Photo', format: (v, r, i) => v?.[0] ? `<button class="p-0 border-0 bg-transparent" type="button" onclick="pageInventoryBrowse.showImage(${i})" title="View image"><img src="${v[0]}" alt="Item" style="width:40px;height:40px;object-fit:cover;border-radius:4px;cursor:zoom-in"></button>` : '-' },
            { key: 'itemCode', label: 'Code' },
            { key: 'name', label: 'Name' },
            { key: 'quantity', label: 'Qty', format: (v, r) => `${v} ${r.unit}` },
            { key: 'quantityPerCarton', label: 'Pieces/carton', format: v => v || '-' },
            { key: 'cartonPrice', label: 'Carton price', format: v => v == null ? '-' : ui.formatCurrency(v) },
            { key: 'sellingPrice', label: 'Price', format: v => ui.formatCurrency(v) },
            { key: 'locationType', label: this.grouped ? 'Locations' : 'Location', format: (value, row) => this.grouped ? `${row.locations?.length || 0} location(s)` : (value === 'store' ? `Store: ${row.store?.name || '-'}` : `Warehouse: ${row.warehouse?.name || '-'}`) }
        ];
        if (seesCost) headers.splice(3, 0, { key: 'unitCost', label: 'Cost', format: v => ui.formatCurrency(v) });
        const table = ui.generateTable(headers, this.items, { actions: this.grouped ? [{ icon: 'fa-eye', title: 'View quantities by location', class: 'text-primary', handler: 'pageInventoryBrowse.showLocations' }] : [] });
        c.innerHTML = this.inventoryLocked ? `<div style="filter:blur(5px);pointer-events:none;user-select:none" aria-hidden="true">${table}</div>` : table;
    }
    showLocations(index) { const item=this.items[index]; if(!item)return; const rows=(item.locations||[]).map(l=>`<tr><td>${l.branch?.name||'-'}</td><td>${l.locationType==='store'?`Store: ${l.store?.name||'-'}`:`Warehouse: ${l.warehouse?.name||'-'}`}</td><td>${l.quantity||0} ${item.unit||''}</td></tr>`).join(''); ui.showModal(`${utils.escapeHtml(item.name)} — quantities`, `<p>Total: <strong>${item.quantity||0} ${utils.escapeHtml(item.unit||'')}</strong></p><div class="table-container"><table><thead><tr><th>Branch</th><th>Location</th><th>Quantity</th></tr></thead><tbody>${rows}</tbody></table></div>`); }
    showImage(index) { const item=this.items[index]; const image=item?.images?.[0]; if(!item||!image)return; ui.showModal(`Item image — ${utils.escapeHtml(item.name)}`, `<div style="text-align:center"><img src="${image}" alt="${utils.escapeHtml(item.name)}" style="max-width:100%;max-height:65vh;object-fit:contain;border-radius:8px"></div>`, '<button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button>'); }
}
const pageInventoryBrowse = new InventoryBrowsePage();
