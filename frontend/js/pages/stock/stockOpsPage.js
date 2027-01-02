class StockOpsPage {
    constructor() { this.items = []; this.categories = []; this.units = []; }
    categoryOptions(selected = '') { return this.categories.map(c => `<option value="${utils.escapeHtml(c.slug)}" ${c.slug === selected ? 'selected' : ''}>${utils.escapeHtml(c.name)}</option>`).join(''); }
    unitOptions(selected = '') { return this.units.map(u => { const value = u.name.toLowerCase(); return `<option value="${utils.escapeHtml(value)}" ${value === selected ? 'selected' : ''}>${utils.escapeHtml(u.name)}${u.abbreviation ? ` (${utils.escapeHtml(u.abbreviation)})` : ''}</option>`; }).join(''); }
    canOperateStock() { return auth.user?.role === 'employer' || auth.user?.activeRoles?.includes('manager') || auth.user?.activeRoles?.includes('main_stock') || (auth.user?.activeRoles?.includes('stock') && auth.user?.isMainStock === true); }
    async render(container) {
        const canOperate = this.canOperateStock();
        this.inventoryLocked = await inventoryModeGuard.isLocked();
        container.innerHTML = `
            ${inventoryModeGuard.notice(this.inventoryLocked)}
            <div class="card mb-4"><div class="card-header"><h3><i class="fas fa-file-import"></i> Pending Purchase Records</h3></div><div class="card-body">${canOperate ? `<div id="pre-record-table">${ui.loader()}</div>` : '<p class="text-secondary">Stock Personnel can view inventory. Main Stock Personnel, designated by the Employer, confirm purchases and enter stock.</p>'}</div></div>
            <div class="card mb-4">
                <div class="card-header">
                    <h3><i class="fas fa-boxes"></i> Stock Operations</h3>
                    ${canOperate ? '<div class="flex gap-2"><button class="btn btn-primary" onclick="pageStockOps.showEnterStock()"><i class="fas fa-truck-loading"></i> Enter Stock</button><button class="btn btn-secondary" onclick="pageStockOps.showCreate()"><i class="fas fa-plus"></i> Add Item</button></div>' : ''}
                </div>
                <div class="card-body">
                    <p class="text-secondary">${canOperate ? 'Main Stock Personnel can enter stock and manage their assigned warehouse operations.' : 'Ordinary Stock Personnel receive stock only through approved transfer requests into their assigned warehouse.'}</p>
                    <div class="search-bar mb-3"><i class="fas fa-search"></i><input type="search" placeholder="Search..." oninput="pageStockOps.search(this.value)"></div>
                    <div id="stock-table">${ui.loader()}</div>
                </div>
            </div>`;
        await Promise.all([this.load(), canOperate ? this.loadPreRecords() : Promise.resolve()]);
    }
    async loadPreRecords() {
        try {
            const res = await preRecordApi.list({ status: 'pending', limit: 100 });
            this.preRecords = res.preRecords || [];
            const el = document.getElementById('pre-record-table');
            if (!this.preRecords.length) { el.innerHTML = ui.emptyState('No purchases waiting to be entered', 'fa-check-circle'); return; }
            el.innerHTML = this.preRecords.map((p, i) => `<div class="p-3 mb-2 rounded" style="background:var(--bg-primary)"><div class="flex justify-between items-center"><div><strong>${p.preRecordId}</strong> · ${p.buyerName || 'Buyer'} · ${p.warehouse?.name || ''}</div><div class="flex gap-1"><button class="btn btn-primary btn-sm" onclick="pageStockOps.confirmPreRecord(${i})">Confirm and enter stock</button><button class="btn btn-danger btn-sm" onclick="pageStockOps.rejectPreRecord(${i})">Reject</button></div></div><div class="mt-2">${(p.items || []).map(it => `<span class="mr-2">${it.itemName} × ${it.cartons ? `${it.cartons} carton(s) (${it.quantity} pieces)` : `${it.quantity} pieces`}</span>${it.imageUrl ? `<img src="${it.imageUrl}" alt="Product" style="width:42px;height:42px;object-fit:cover">` : ''}`).join('')}</div>${p.receiptImageUrl ? `<a href="${p.receiptImageUrl}" target="_blank" rel="noopener">View purchase receipt</a>` : ''}</div>`).join('');
        } catch (err) { const el = document.getElementById('pre-record-table'); if (el) el.innerHTML = ui.errorState(err.message); }
    }
    confirmPreRecord(i) {
        const p = this.preRecords?.[i]; if (!p) return;
        const content = `<p>Enter or confirm quantities for ${p.preRecordId}. Take item photos if needed.</p>
            ${(p.items || []).map((item, index) => `<div class="form-group"><label>${utils.escapeHtml(item.itemName)} · ${item.quantity} pieces${item.cartons ? ` (${item.cartons} cartons × ${item.quantityPerCarton})` : ''}</label><input type="file" id="confirm-photo-${index}" accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp" capture="environment"><small>Optional JPG/JPEG, PNG, or WebP photo; maximum 5 MB.</small></div>`).join('')}
            <div class="form-group"><label>Delivery quality check</label><select id="confirm-delivery-quality"><option value="unknown">Not assessed</option><option value="acceptable">Acceptable</option><option value="issues">Issues found</option></select></div>
            <div class="form-group"><label>Delivery quality notes</label><textarea id="confirm-delivery-quality-notes" maxlength="1000" placeholder="Optional: note damage, shortages, or quality concerns"></textarea></div>
            <div class="form-group"><label>Confirmation notes</label><textarea id="confirm-notes"></textarea></div>`;
        const footer = `<button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button><button class="btn btn-primary" onclick="pageStockOps.submitConfirmPreRecord(${i})">Confirm and enter stock</button>`;
        ui.showModal('Confirm purchase', content, footer);
    }
    async submitConfirmPreRecord(i) {
        const p = this.preRecords?.[i]; if (!p) return;
        try {
            const itemImages = [];
            for (const [index] of (p.items || []).entries()) {
                const imageUrl = await utils.readImageFile(`confirm-photo-${index}`);
                if (imageUrl) itemImages.push({ index, imageUrl });
            }
            await preRecordApi.confirm(p._id, { notes: document.getElementById('confirm-notes')?.value || '', deliveryQuality: document.getElementById('confirm-delivery-quality')?.value || 'unknown', deliveryQualityNotes: document.getElementById('confirm-delivery-quality-notes')?.value || '', itemImages });
            ui.closeModal(); ui.showToast('success', 'Entered', 'Purchase added to inventory'); this.loadPreRecords(); this.load();
        } catch (err) { ui.showToast('error', 'Cannot confirm', err.message); }
    }
    rejectPreRecord(i) {
        const p = this.preRecords?.[i]; if (!p) return;
        const reason = prompt(`Reason for rejecting ${p.preRecordId}:`);
        if (!reason?.trim()) return;
        preRecordApi.reject(p._id, { reason: reason.trim() }).then(() => { ui.showToast('success', 'Rejected', 'Purchase rejected'); this.loadPreRecords(); }).catch(err => ui.showToast('error', 'Cannot reject', err.message));
    }
    async load() {
        try {
            const res = await inventoryApi.list({ limit: 100, operations: 'true' });
            this.items = res.items || [];
            this.renderTable();
        } catch (err) { document.getElementById('stock-table').innerHTML = ui.errorState(err.message); }
    }
    search(q) {
        clearTimeout(this._t);
        this._t = setTimeout(async () => {
                try { const res = await inventoryApi.list({ search: q, limit: 100, operations: 'true' }); this.items = res.items || []; this.renderTable(); } catch {}
        }, 300);
    }
    renderTable() {
        const c = document.getElementById('stock-table');
        if (!this.items.length) { c.innerHTML = ui.emptyState('No items', 'fa-box-open'); return; }
        const headers = [
            { key: 'itemCode', label: 'Code' },
            { key: 'name', label: 'Name' },
            { key: 'quantity', label: 'Qty', format: (v, r) => `<span class="${v <= r.reorderPoint ? 'text-danger' : ''}">${v} ${r.unit}</span>` },
            { key: 'locationType', label: 'Location', format: (value, row) => value === 'store' ? `Store: ${row.store?.name || '-'}` : `Warehouse: ${row.warehouse?.name || '-'}` }
        ];
        c.innerHTML = inventoryModeGuard.wrap(ui.generateTable(headers, this.items), this.inventoryLocked);
    }
    async showEnterStock() {
        const locationRes = await inventoryApi.options();
        this.categories = locationRes.categories || []; this.units = locationRes.units || [];
        const warehouses = locationRes.warehouses || [];
        if (!warehouses.length) { ui.showToast('warning', 'No warehouses', 'Create a warehouse before entering stock'); return; }
        const content = `<form id="direct-stock-form">
            <div class="form-group"><label>Warehouse *</label><select id="direct-stock-warehouse" required>${warehouses.map(w => `<option value="${w._id}">${utils.escapeHtml(w.name)}</option>`).join('')}</select></div>
            <div class="form-group"><label>Supplier</label><input type="text" id="direct-stock-supplier" maxlength="160"></div>
            <div id="direct-stock-items"><div class="direct-stock-item grid-4 gap-2 mb-2">
                <div class="form-group"><label>Code</label><input type="text" class="ds-code"></div><div class="form-group"><label>Name *</label><input type="text" class="ds-name"></div><div class="form-group"><label>Category *</label><select class="ds-category">${this.categoryOptions('other')}</select></div><div class="form-group"><label>Unit *</label><select class="ds-unit">${this.unitOptions('pieces')}</select></div><div class="form-group"><label>Sold as</label><select class="ds-mode"><option value="pieces">Pieces</option><option value="cartons">Cartons</option></select></div><div class="form-group"><label>Qty / cartons *</label><input type="number" class="ds-qty" min="0.01" step="0.01"></div><div class="form-group ds-carton-fields hidden"><label>Pieces per carton *</label><input type="number" class="ds-qpc" min="0.01" step="0.01"></div><div class="form-group ds-carton-fields hidden"><label>Carton price *</label><input type="number" class="ds-carton-price" min="0" step="0.01"></div><div class="form-group"><label>Cost per piece</label><input type="number" class="ds-cost" min="0" step="0.01"></div>
            </div></div>
            <button type="button" class="btn btn-secondary btn-sm" onclick="pageStockOps.addDirectStockRow()">+ Add Item</button>
            <div class="form-group mt-3"><label>Supplier receipt image *</label><input type="file" id="direct-stock-receipt" accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp" capture="environment" required><small>Required. JPG/JPEG, PNG, or WebP; maximum 5 MB. This receipt will be visible to the cashier.</small></div>
        </form>`;
        ui.showModal('Enter Stock Directly', content, '<button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button><button class="btn btn-primary" onclick="pageStockOps.submitDirectStock()">Enter Stock</button>');
        this.bindDirectStockRows();
    }
    addDirectStockRow() {
        const c = document.getElementById('direct-stock-items');
        if (!c) return;
        const row = document.createElement('div'); row.className = 'direct-stock-item grid-4 gap-2 mb-2';
        row.innerHTML = `<div class="form-group"><label>Code</label><input type="text" class="ds-code"></div><div class="form-group"><label>Name *</label><input type="text" class="ds-name"></div><div class="form-group"><label>Category *</label><select class="ds-category">${this.categoryOptions('other')}</select></div><div class="form-group"><label>Unit *</label><select class="ds-unit">${this.unitOptions('pieces')}</select></div><div class="form-group"><label>Sold as</label><select class="ds-mode"><option value="pieces">Pieces</option><option value="cartons">Cartons</option></select></div><div class="form-group"><label>Qty / cartons *</label><input type="number" class="ds-qty" min="0.01" step="0.01"></div><div class="form-group ds-carton-fields hidden"><label>Pieces per carton *</label><input type="number" class="ds-qpc" min="0.01" step="0.01"></div><div class="form-group ds-carton-fields hidden"><label>Carton price *</label><input type="number" class="ds-carton-price" min="0" step="0.01"></div><div class="form-group"><label>Cost per piece</label><input type="number" class="ds-cost" min="0" step="0.01"></div>`;
        c.appendChild(row); this.bindDirectStockRows();
    }
    bindDirectStockRows() {
        document.querySelectorAll('.ds-mode').forEach(select => {
            if (select.dataset.bound) return;
            select.dataset.bound = 'true';
            select.addEventListener('change', () => {
                const row = select.closest('.direct-stock-item');
                row.querySelectorAll('.ds-carton-fields').forEach(el => el.classList.toggle('hidden', select.value !== 'cartons'));
                row.querySelector('.ds-cost').disabled = select.value === 'cartons';
            });
        });
    }
    async submitDirectStock() {
        const items = [];
        for (const row of document.querySelectorAll('.direct-stock-item')) {
            const name = row.querySelector('.ds-name')?.value.trim();
            const qty = Number(row.querySelector('.ds-qty')?.value);
            const mode = row.querySelector('.ds-mode')?.value || 'pieces';
            const qpc = Number(row.querySelector('.ds-qpc')?.value);
            const cartonPrice = Number(row.querySelector('.ds-carton-price')?.value);
            const cost = Number(row.querySelector('.ds-cost')?.value);
            if (!name && !qty) continue;
            if (!name || !Number.isFinite(qty) || qty <= 0 || (mode === 'cartons' && (!Number.isFinite(qpc) || qpc <= 0 || !Number.isFinite(cartonPrice) || cartonPrice < 0)) || (mode === 'pieces' && (!Number.isFinite(cost) || cost < 0))) {
                ui.showToast('warning', 'Invalid item', 'Enter a name, quantity, and valid cost for every item'); return;
            }
            items.push({ itemCode: row.querySelector('.ds-code')?.value.trim().toUpperCase(), itemName: name, category: row.querySelector('.ds-category')?.value || 'other', unit: row.querySelector('.ds-unit')?.value || 'pieces', quantity: mode === 'pieces' ? qty : undefined, cartons: mode === 'cartons' ? qty : undefined, quantityPerCarton: mode === 'cartons' ? qpc : undefined, cartonPrice: mode === 'cartons' ? cartonPrice : undefined, unitCost: mode === 'pieces' ? cost : undefined });
        }
        if (!items.length) { ui.showToast('warning', 'Validation', 'Add at least one item'); return; }
        try {
            const receiptImageUrl = await utils.readImageFile('direct-stock-receipt');
            if (!receiptImageUrl) { ui.showToast('warning', 'Receipt required', 'Take or choose the supplier receipt image'); return; }
            await preRecordApi.direct({ warehouseId: document.getElementById('direct-stock-warehouse').value, items, receiptImageUrl, supplier: { name: document.getElementById('direct-stock-supplier').value.trim() } });
            ui.closeModal(); ui.showToast('success', 'Stock entered', 'Stock is available now and the receipt was sent to the cashier.'); this.load();
        } catch (err) { ui.showToast('error', 'Could not enter stock', err.message); }
    }
    async showCreate() {
        const locationRes = await inventoryApi.options();
        this.categories = locationRes.categories || []; this.units = locationRes.units || [];
        const locations = [...(locationRes.warehouses || []).map(item => ({ ...item, locationType: 'warehouse' })), ...(locationRes.stores || []).map(item => ({ ...item, locationType: 'store' }))];
        if (!locations.length) { ui.showToast('warning', 'No stock locations', 'Create a store or warehouse first'); return; }
        const content = `
            <form id="stk-form">
                <div class="grid-2 gap-3">
                    <div class="form-group"><label>Code (leave blank to generate)</label><input type="text" id="s-code"></div>
                    <div class="form-group"><label>Name *</label><input type="text" id="s-name" required></div>
                </div>
                <div class="form-group"><label>Item photo</label><input type="file" id="s-image" accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp" capture="environment"><small>Optional JPG/JPEG, PNG, or WebP image; maximum 5 MB.</small></div>
                <div class="form-group"><label>Stock location *</label><select id="s-location" required>${locations.map(location => `<option value="${location.locationType}:${location._id}">${location.locationType === 'store' ? 'Store' : 'Warehouse'}: ${utils.escapeHtml(location.name)}</option>`).join('')}</select></div>
                <div class="grid-2 gap-3">
                    <div class="form-group"><label>Category *</label><select id="s-cat" required>${this.categoryOptions('other')}</select></div>
                    <div class="form-group"><label>Unit *</label><select id="s-unit" required>${this.unitOptions('pieces')}</select></div>
                </div>
                <div class="grid-3 gap-3">
                    <div class="form-group"><label>Stock supplied as</label><select id="s-mode"><option value="pieces">Pieces</option><option value="cartons">Cartons</option></select></div>
                    <div class="form-group" id="s-piece-qty"><label>Quantity (pieces)</label><input type="number" id="s-qty" min="0"></div>
                    <div class="form-group hidden" id="s-carton-count"><label>Quantity (cartons)</label><input type="number" id="s-cartons" min="0" step="0.01"></div>
                </div>
                <div class="grid-3 gap-3">
                    <div class="form-group" id="s-qpc-field"><label>Pieces per carton (optional)</label><input type="number" id="s-qpc" min="0.01" step="0.01"></div>
                    <div class="form-group" id="s-carton-price-field"><label>Purchase price per carton (optional)</label><input type="number" id="s-carton-price" min="0" step="0.01"></div>
                    <div class="form-group"><label>Cost per piece</label><input type="number" id="s-cost" step="0.01"></div>
                    ${(auth.user.role === 'employer' || auth.user.activeRoles?.includes('manager')) ? '<div class="form-group"><label>Selling price per piece</label><input type="number" id="s-price" min="0" step="0.01"></div>' : ''}
                    <div class="form-group"><label>Safety stock (low-stock alert at)</label><input type="number" id="s-safety-stock" min="0" step="1" value="20"></div>
                </div>
            </form>`;
        const footer = `<button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button><button class="btn btn-primary" onclick="pageStockOps.create()">Create</button>`;
        ui.showModal('Add Item', content, footer);
        document.getElementById('s-mode').addEventListener('change', event => {
            const cartons = event.target.value === 'cartons';
            document.getElementById('s-piece-qty').classList.toggle('hidden', cartons);
            document.getElementById('s-carton-count').classList.toggle('hidden', !cartons);
            document.getElementById('s-cost').disabled = cartons;
        });
    }
    async create() {
        try {
            const images = [];
            const photo = await utils.readImageFile('s-image');
            if (photo) images.push(photo);
            const [locationType, locationId] = document.getElementById('s-location').value.split(':');
            await inventoryApi.create({
                ...(locationType === 'store' ? { storeId: locationId } : { warehouseId: locationId }),
                itemCode: document.getElementById('s-code').value.toUpperCase(),
                name: document.getElementById('s-name').value,
                category: document.getElementById('s-cat').value.toLowerCase(),
                unit: document.getElementById('s-unit').value.toLowerCase(),
                quantity: document.getElementById('s-mode').value === 'pieces' ? parseFloat(document.getElementById('s-qty').value) : undefined,
                cartons: document.getElementById('s-mode').value === 'cartons' ? parseFloat(document.getElementById('s-cartons').value) : undefined,
                quantityPerCarton: parseFloat(document.getElementById('s-qpc').value) || undefined,
                cartonPrice: document.getElementById('s-carton-price').value === '' ? undefined : parseFloat(document.getElementById('s-carton-price').value),
                unitCost: document.getElementById('s-mode').value === 'pieces' ? parseFloat(document.getElementById('s-cost').value) : undefined,
                sellingPrice: parseFloat(document.getElementById('s-price')?.value) || 0,
                safetyStock: Number(document.getElementById('s-safety-stock')?.value || 20),
                images
            });
            ui.closeModal(); ui.showToast('success', 'Created', 'Item added'); this.load();
        } catch (err) { ui.showToast('error', 'Error', err.message); }
    }
}
const pageStockOps = new StockOpsPage();
window.pageStockOps = pageStockOps;
