class InventoryPage {
    constructor() { this.items = []; this.warehouses = []; this.stores = []; this.categories = []; this.units = []; this.filter = {}; }
    canOperateStock() { return auth.user?.role === 'employer' || auth.user?.activeRoles?.includes('manager') || auth.user?.activeRoles?.includes('main_stock') || (auth.user?.activeRoles?.includes('stock') && auth.user?.isMainStock === true) || auth.user?.delegatedPermissions?.some(permission => permission.key === 'inventory.adjust' && permission.enabled); }
    canSetPrice() { return auth.user?.role === 'employer' || auth.user?.activeRoles?.includes('manager'); }

    async render(container, params = {}) {
        this.filter = params.storeId ? { storeId: params.storeId } : (params.warehouseId ? { warehouseId: params.warehouseId } : {});
        container.innerHTML = `
            <div class="card">
                <div class="card-header">
                    <h3><i class="fas fa-boxes"></i> Inventory</h3>
                    <div class="flex gap-2">${this.canOperateStock() ? '<button class="btn btn-secondary" onclick="pageInventory.showImport()"><i class="fas fa-file-import"></i> Import CSV</button><button class="btn btn-primary" onclick="pageInventory.showCreate()"><i class="fas fa-plus"></i> Add Item</button>' : ''}<button class="btn btn-secondary" onclick="pageInventory.exportStock('csv')"><i class="fas fa-file-excel"></i> Export Excel</button><button class="btn btn-secondary" onclick="pageInventory.exportStock('pdf')"><i class="fas fa-file-pdf"></i> Export PDF</button></div>
                </div>
                <div class="card-body">
                    ${this.canOperateStock() ? '' : '<p class="text-secondary">Stock Personnel can browse inventory. Main Stock Personnel, designated by the Employer, can add items and change quantities.</p>'}
                    <div class="flex gap-2 mb-3">
                        <div class="search-bar flex-1">
                            <i class="fas fa-search"></i>
                            <input type="search" placeholder="Search items..." oninput="pageInventory.search(this.value)">
                        </div>
                    </div>
                    <div id="inv-table">${ui.loader()}</div>
                </div>
            </div>
        `;
        await Promise.all([this.loadWarehouses(), this.load()]);
    }

    async loadWarehouses() {
        try {
            const result = await inventoryApi.options();
            this.warehouses = result.warehouses || [];
            this.stores = result.stores || [];
            this.categories = result.categories || [];
            this.units = result.units || [];
        } catch { this.warehouses = []; this.stores = []; }
    }

    async load() {
        try {
            const res = await inventoryApi.list({ ...this.filter, limit: 100 });
            this.items = res.items || []; this.grouped = !!res.grouped;
            this.renderTable();
        } catch (err) { document.getElementById('inv-table').innerHTML = ui.errorState(err.message); }
    }

    async exportStock(format) {
        try {
            const headers = auth.getAuthHeaders();
            const response = await fetch(`${CONFIG.API_BASE_URL}/inventory/export.${format}?${qs(this.filter)}`, { headers, credentials: 'include' });
            if (!response.ok) { const data = await response.json().catch(() => ({})); throw new Error(data.error || 'Export failed'); }
            const blob = await response.blob(); const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = `stockguardpro-inventory.${format === 'csv' ? 'csv' : 'pdf'}`; link.click(); URL.revokeObjectURL(url);
        } catch (err) { ui.showToast('error', 'Export failed', err.message); }
    }

    search(q) {
        clearTimeout(this._t);
        this._t = setTimeout(async () => {
            try {
                const res = await inventoryApi.list({ ...this.filter, search: q, limit: 100 });
                this.items = res.items || []; this.grouped = !!res.grouped;
                this.renderTable();
            } catch {}
        }, 300);
    }

    renderTable() {
        const c = document.getElementById('inv-table');
        if (!this.items.length) { c.innerHTML = ui.emptyState('No items', 'fa-box-open'); return; }
        const headers = [
            { key: 'images', label: 'Photo', format: (v, r, i) => v?.[0] ? `<button class="p-0 border-0 bg-transparent" type="button" onclick="pageInventory.showImage(${i})" title="View or edit image"><img src="${v[0]}" alt="Item" style="width:52px;height:52px;object-fit:cover;border-radius:6px;cursor:zoom-in"></button>` : (this.canOperateStock() ? `<button class="btn btn-sm btn-secondary" type="button" onclick="pageInventory.showImageEdit(${i})" title="Add item image"><i class="fas fa-image"></i> Add image</button>` : '<span class="text-muted">No image</span>') },
            { key: 'itemCode', label: 'Code' },
            { key: 'name', label: 'Name' },
            { key: 'category', label: 'Category' },
            { key: 'quantity', label: 'Qty', format: (v, r) => `${v} ${r.unit}` },
            { key: 'quantity', label: 'Cartons remaining', format: (v, r) => r.quantityPerCarton ? `${(Number(v) / Number(r.quantityPerCarton)).toFixed(2)}` : '-' },
            { key: 'unitCost', label: 'Cost price / piece', format: v => ui.formatCurrency(v) },
            { key: 'quantityPerCarton', label: 'Pieces/carton', format: v => v || '-' },
            { key: 'cartonPrice', label: 'Carton price', format: v => v == null ? '-' : ui.formatCurrency(v) },
            { key: 'sellingPrice', label: 'Price', format: v => ui.formatCurrency(v) },
            { key: 'locationType', label: this.grouped ? 'Locations' : 'Location', format: (value, row) => this.grouped ? `${row.locations?.length || 0} location(s)` : (value === 'store' ? `Store: ${row.store?.name || '-'}` : `Warehouse: ${row.warehouse?.name || '-'}`) }
        ];
        const actions = this.grouped ? [{ icon: 'fa-eye', title: 'View quantities by location', class: 'text-primary', handler: 'pageInventory.showLocations' }] : [
            ...(this.canOperateStock() ? [
            { icon: 'fa-edit', title: 'Edit', class: 'text-primary', handler: 'pageInventory.showEdit' },
            { icon: 'fa-sliders-h', title: 'Adjust', class: 'text-warning', handler: 'pageInventory.showAdjust' }
            ] : []),
            ...(this.canSetPrice() ? [{ icon: 'fa-tag', title: 'Set selling price', class: 'text-success', handler: 'pageInventory.showSetSellingPrice' }] : []),
            { icon: 'fa-history', title: 'Transfer details', class: 'text-info', handler: 'pageInventory.showTransferDetails' }
        ];
        c.innerHTML = ui.generateTable(headers, this.items, { actions });
    }

    showLocations(index) {
        const item = this.items[index]; if (!item) return;
        const rows = (item.locations || []).map(location => `<tr><td>${location.branch?.name || '-'}</td><td>${location.locationType === 'store' ? `Store: ${location.store?.name || '-'}` : `Warehouse: ${location.warehouse?.name || '-'}`}</td><td>${location.quantity || 0} ${item.unit || ''}</td><td>${location.cartons == null ? '-' : location.cartons.toFixed(2)}</td></tr>`).join('');
        const branches = Object.entries(item.branchQuantities || {}).map(([name, quantity]) => `<span class="status-badge pending mr-1">${utils.escapeHtml(name)}: ${quantity} ${utils.escapeHtml(item.unit || '')}</span>`).join('');
        ui.showModal(`${utils.escapeHtml(item.name)} — quantities`, `<p class="text-secondary">Total: <strong>${item.quantity || 0} ${utils.escapeHtml(item.unit || '')}</strong></p>${auth.user?.role === 'employer' ? `<div class="mb-3">${branches}</div>` : ''}<div class="table-container"><table><thead><tr><th>Branch</th><th>Location</th><th>Pieces</th><th>Cartons</th></tr></thead><tbody>${rows || '<tr><td colspan="4">No location quantities</td></tr>'}</tbody></table></div>`);
    }

    showCreate() {
        if (!this.warehouses.length && !this.stores.length) { ui.showToast('warning', 'No stock locations', 'Create a store or warehouse first'); return; }
        const locations = [...this.warehouses.map(item => ({ ...item, locationType: 'warehouse' })), ...this.stores.map(item => ({ ...item, locationType: 'store' }))];
        const content = `
            <form id="inv-form">
                <div class="grid-2 gap-3">
                    <div class="form-group"><label>Code <span class="text-muted">(automatic)</span></label><input type="text" id="i-code" oninput="this.dataset.edited='true'" placeholder="Generated from item name; editable"></div>
                    <div class="form-group"><label>Name *</label><input type="text" id="i-name" required oninput="pageInventory.previewCode(this.value)"></div>
                </div>
                <div class="form-group">
                    <label>Stock location *</label>
                    <select id="i-location" required>
                        ${locations.map(location => `<option value="${location.locationType}:${location._id}">${location.locationType === 'store' ? 'Store' : 'Warehouse'}: ${utils.escapeHtml(location.name)}</option>`).join('')}
                    </select>
                </div>
                <div class="grid-2 gap-3">
                    <div class="form-group"><label>Category *</label><select id="i-cat" required>${this.categories.map(c => `<option value="${utils.escapeHtml(c.slug)}">${utils.escapeHtml(c.name)}</option>`).join('')}</select></div>
                    <div class="form-group"><label>Unit *</label><select id="i-unit" required>${this.units.map(u => `<option value="${utils.escapeHtml(u.name.toLowerCase())}">${utils.escapeHtml(u.name)}${u.abbreviation ? ` (${utils.escapeHtml(u.abbreviation)})` : ''}</option>`).join('')}</select></div>
                </div>
                <div class="grid-3 gap-3">
                    <div class="form-group"><label>Stock supplied as</label><select id="i-stock-mode"><option value="pieces">Pieces</option><option value="cartons">Cartons</option></select></div>
                    <div class="form-group" id="i-piece-qty"><label>Quantity (pieces) *</label><input type="number" id="i-qty" min="0" step="0.01"></div>
                    <div class="form-group hidden" id="i-carton-qty"><label>Quantity (cartons) *</label><input type="number" id="i-cartons" min="0" step="0.01"></div>
                </div>
                <div class="grid-3 gap-3"><div class="form-group hidden" id="i-qpc-field"><label>Pieces per carton *</label><input type="number" id="i-qpc" min="0.01" step="0.01"></div><div class="form-group hidden" id="i-carton-price-field"><label>Purchase price per carton *</label><input type="number" id="i-carton-price" min="0" step="0.01"></div><div class="form-group"><label>Cost per piece *</label><input type="number" id="i-cost" min="0" step="0.01"></div>
                    ${this.canSetPrice() ? '<div class="form-group"><label>Selling price per piece</label><input type="number" id="i-price" min="0" step="0.01"></div>' : ''}</div>
                <div class="grid-3 gap-3"><div class="form-group"><label>Expiry date</label><input type="date" id="i-expiry"></div><div class="form-group"><label>Supplier lead time (days)</label><input type="number" id="i-lead-time" min="0" value="0"></div><div class="form-group"><label>Safety stock (low-stock alert at)</label><input type="number" id="i-safety-stock" min="0" value="20"></div></div>
                <div class="form-group"><label>Take or choose item photo</label><input type="file" id="i-image" accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp" capture="environment"><small>JPG/JPEG, PNG, or WebP; maximum 5 MB.</small></div>
            </form>
        `;
        const footer = `
            <button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button>
            <button class="btn btn-primary" onclick="pageInventory.save()"><i class="fas fa-save"></i> Create</button>
        `;
        ui.showModal('New Inventory Item', content, footer);
        this.editingId = null;
        this.previewCode('');
        document.getElementById('i-stock-mode').addEventListener('change', event => {
            const cartons = event.target.value === 'cartons';
            document.getElementById('i-piece-qty').classList.toggle('hidden', cartons);
            document.getElementById('i-carton-qty').classList.toggle('hidden', !cartons);
            document.getElementById('i-qpc-field').classList.toggle('hidden', !cartons);
            document.getElementById('i-carton-price-field').classList.toggle('hidden', !cartons);
            document.getElementById('i-cost').disabled = cartons;
        });
        ['i-cartons','i-qpc','i-carton-price'].forEach(id => document.getElementById(id)?.addEventListener('input', () => {
            const cartons = Number(document.getElementById('i-cartons')?.value || 0);
            const pieces = Number(document.getElementById('i-qpc')?.value || 0);
            const cartonPrice = Number(document.getElementById('i-carton-price')?.value || 0);
            const cost = document.getElementById('i-cost');
            if (cost && pieces > 0 && cartonPrice >= 0) cost.value = (cartonPrice / pieces).toFixed(2);
        }));
    }

    showImport() {
        const locations = [...this.warehouses.map(w => ({ ...w, locationType: 'warehouse' })), ...this.stores.map(s => ({ ...s, locationType: 'store' }))];
        if (!locations.length) return ui.showToast('warning', 'No stock locations', 'Create a warehouse or store first');
        this.importRows = [];
        ui.showModal('Import inventory CSV', `<p class="text-secondary">CSV columns: name, category, unit, quantity, unitCost, sellingPrice, cartons, quantityPerCarton, cartonPrice, itemCode. Location is selected below for each row.</p><button class="btn btn-link p-0 mb-2" onclick="pageInventory.downloadImportTemplate()">Download template</button><input type="file" id="inventory-import-file" accept=".csv,text/csv" onchange="pageInventory.readImportFile(this)"><div id="inventory-import-preview" class="mt-3"><p class="text-muted">Choose a CSV file to preview and edit before importing.</p></div>`, `<button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button><button class="btn btn-primary" id="inventory-import-submit" disabled onclick="pageInventory.doImport()"><i class="fas fa-upload"></i> Import rows</button>`);
    }

    parseCsv(text) {
        const rows=[]; let row=[], cell='', quoted=false;
        for(let i=0;i<text.length;i++){const ch=text[i], next=text[i+1]; if(ch==='"'&&quoted&&next==='"'){cell+='"';i++;} else if(ch==='"'){quoted=!quoted;} else if(ch===','&&!quoted){row.push(cell.trim());cell='';} else if((ch==='\n'||ch==='\r')&&!quoted){if(ch==='\r'&&next==='\n')i++;row.push(cell.trim());if(row.some(Boolean))rows.push(row);row=[];cell='';} else cell+=ch;}
        if(cell||row.length){row.push(cell.trim());if(row.some(Boolean))rows.push(row);} if(rows.length<2)return [];
        const headers=rows.shift().map(h=>h.toLowerCase().replace(/[^a-z0-9]+/g,''));
        return rows.map(values=>Object.fromEntries(headers.map((h,i)=>[h,values[i]||''])));
    }

    async readImportFile(input) {
        const file=input.files?.[0]; if(!file)return;
        try { this.importRows=this.parseCsv(await file.text()); if(!this.importRows.length)throw new Error('The CSV has no data rows'); this.renderImportPreview(); }
        catch(err){ui.showToast('error','Invalid CSV',err.message);}
    }

    renderImportPreview() {
        const box=document.getElementById('inventory-import-preview'); const locations=[...this.warehouses.map(w=>({...w,locationType:'warehouse'})),...this.stores.map(s=>({...s,locationType:'store'}))];
        const esc=v=>utils.escapeHtml(String(v??''));
        box.innerHTML=`<p><strong>${this.importRows.length}</strong> row(s) loaded. Edit values before importing.</p><div class="table-container" style="max-height:420px;overflow:auto"><table><thead><tr><th>Code</th><th>Name</th><th>Category</th><th>Unit</th><th>Qty</th><th>Cost</th><th>Selling</th><th>Cartons</th><th>Pieces/carton</th><th>Carton price</th><th>Location</th></tr></thead><tbody>${this.importRows.map((r,i)=>{const category=String(r.category||'other').toLowerCase(), unit=String(r.unit||'pieces').toLowerCase(); const categories=this.categories.map(c=>`<option value="${esc(c.slug)}" ${c.slug===category?'selected':''}>${esc(c.name)}</option>`).join('')+(!this.categories.some(c=>c.slug===category)?`<option value="${esc(category)}" selected>${esc(category)}</option>`:''); const units=this.units.map(u=>{const value=u.name.toLowerCase();return `<option value="${esc(value)}" ${value===unit?'selected':''}>${esc(u.name)}</option>`}).join('')+(!this.units.some(u=>u.name.toLowerCase()===unit)?`<option value="${esc(unit)}" selected>${esc(unit)}</option>`:''); return `<tr data-import-row="${i}"><td><input data-field="itemCode" value="${esc(r.itemcode)}"></td><td><input data-field="name" value="${esc(r.name)}"></td><td><select data-field="category">${categories}</select></td><td><select data-field="unit">${units}</select></td><td><input data-field="quantity" type="number" step="0.01" value="${esc(r.quantity||'0')}"></td><td><input data-field="unitCost" type="number" step="0.01" value="${esc(r.unitcost||r.cost||'0')}"></td><td><input data-field="sellingPrice" type="number" step="0.01" value="${esc(r.sellingprice||'0')}"></td><td><input data-field="cartons" type="number" step="0.01" value="${esc(r.cartons)}"></td><td><input data-field="quantityPerCarton" type="number" step="0.01" value="${esc(r.quantitypercarton)}"></td><td><input data-field="cartonPrice" type="number" step="0.01" value="${esc(r.cartonprice)}"></td><td><select data-field="location">${locations.map(l=>`<option value="${l.locationType}:${l._id}" ${String(r.locationid||r.warehouseid||r.storeid)===String(l._id)?'selected':''}>${l.locationType}: ${esc(l.name)}</option>`).join('')}</select></td></tr>`;}).join('')}</tbody></table></div>`;
        document.getElementById('inventory-import-submit').disabled=false;
    }

    downloadImportTemplate() { const csv='name,category,unit,quantity,unitCost,sellingPrice,cartons,quantityPerCarton,cartonPrice,itemCode\nScrew,tools,pieces,100,10,15,,,,\n'; const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));a.download='inventory-import-template.csv';a.click(); }

    async doImport() {
        const rows=[...document.querySelectorAll('[data-import-row]')].map(tr=>{const get=f=>tr.querySelector(`[data-field="${f}"]`)?.value?.trim()||'';const [type,id]=get('location').split(':');const number=f=>get(f)===''?undefined:Number(get(f));return { itemCode:get('itemCode')||undefined,name:get('name'),category:get('category')||undefined,unit:get('unit')||undefined,quantity:number('quantity'),unitCost:number('unitCost'),sellingPrice:number('sellingPrice'),cartons:number('cartons'),quantityPerCarton:number('quantityPerCarton'),cartonPrice:number('cartonPrice'),...(type==='store'?{storeId:id}:{warehouseId:id})};});
        try { const result=await inventoryApi.importItems({items:rows}); ui.closeModal(); const parts=[`${result.createdCount ?? result.created?.length ?? 0} new`,`${result.updatedCount ?? result.updated?.length ?? 0} updated`,`${result.pendingApprovalCount || 0} stock changes awaiting approval`,`${result.failed} failed`]; ui.showToast(result.failed?'warning':'success','Import complete',`${parts.join(' · ')}${result.errors?.[0]?`: row ${result.errors[0].row} — ${result.errors[0].error}`:''}`); await this.load(); } catch(err){ui.showToast('error','Import failed',err.message);}
    }

    previewCode(name) {
        const code = document.getElementById('i-code');
        if (!code || this.editingId || code.dataset.edited === 'true') return;
        const base = (String(name || 'ITEM').toUpperCase().replace(/[^A-Z0-9]/g, '') || 'ITEM').padEnd(3, 'X').slice(0, 3);
        code.value = `${base}001`; code.dataset.preview = 'true';
    }

    showEdit(index) {
        const it = this.items[index];
        if (!it) return;
        this.editingId = it._id;
        const content = `
            <form id="inv-form">
                <div class="form-group"><label>Name</label><input type="text" id="i-name" value="${utils.escapeHtml(it.name)}"></div>
                <div class="grid-2 gap-3">
                    <div class="form-group"><label>Unit Cost</label><input type="number" id="i-cost" value="${it.unitCost}" step="0.01"></div>
                    ${this.canSetPrice() ? `<div class="form-group"><label>Selling Price</label><input type="number" id="i-price" value="${it.sellingPrice || 0}" min="0" step="0.01"></div>` : ''}
                </div>
                <div class="grid-2 gap-3"><div class="form-group"><label>Pieces per carton</label><input type="number" id="i-qpc" value="${it.quantityPerCarton || ''}" min="0.01" step="0.01"></div><div class="form-group"><label>Carton price</label><input type="number" id="i-carton-price" value="${it.cartonPrice ?? ''}" min="0" step="0.01"></div></div>
                <div class="grid-3 gap-3"><div class="form-group"><label>Expiry date</label><input type="date" id="i-expiry" value="${it.expiryDate ? String(it.expiryDate).slice(0,10) : ''}"></div><div class="form-group"><label>Supplier lead time (days)</label><input type="number" id="i-lead-time" min="0" value="${it.leadTimeDays || 0}"></div><div class="form-group"><label>Safety stock (low-stock alert at)</label><input type="number" id="i-safety-stock" min="0" value="${it.safetyStock ?? 20}"></div></div>
            </form>
        `;
        const footer = `
            <button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button>
            <button class="btn btn-primary" onclick="pageInventory.update()"><i class="fas fa-save"></i> Save</button>
        `;
        ui.showModal('Edit Item', content, footer);
    }

    async save() {
        let images = [];
        try { const image = await utils.readImageFile('i-image'); if (image) images = [image]; }
        catch (err) { ui.showToast('warning', 'Invalid image', err.message); return; }
        const data = {
            ...(() => { const [type, id] = document.getElementById('i-location').value.split(':'); return type === 'store' ? { storeId: id } : { warehouseId: id }; })(),
            itemCode: (document.getElementById('i-code').dataset.preview === 'true' && document.getElementById('i-code').dataset.edited !== 'true') ? '' : document.getElementById('i-code').value.toUpperCase(),
            name: document.getElementById('i-name').value,
            category: document.getElementById('i-cat').value.toLowerCase(),
            unit: document.getElementById('i-unit').value.toLowerCase(),
            quantity: document.getElementById('i-stock-mode').value === 'pieces' ? Number(document.getElementById('i-qty').value) : undefined,
            cartons: document.getElementById('i-stock-mode').value === 'cartons' ? Number(document.getElementById('i-cartons').value) : undefined,
            quantityPerCarton: document.getElementById('i-stock-mode').value === 'cartons' ? Number(document.getElementById('i-qpc').value) : undefined,
            cartonPrice: document.getElementById('i-stock-mode').value === 'cartons' ? Number(document.getElementById('i-carton-price').value) : undefined,
            unitCost: document.getElementById('i-stock-mode').value === 'pieces' ? Number(document.getElementById('i-cost').value) : undefined,
            sellingPrice: this.canSetPrice() ? (parseFloat(document.getElementById('i-price')?.value) || 0) : undefined,
            expiryDate: document.getElementById('i-expiry')?.value || null,
            leadTimeDays: Number(document.getElementById('i-lead-time')?.value || 0),
            safetyStock: Number(document.getElementById('i-safety-stock')?.value || 0),
            images
        };
        const cartonMode = data.cartons !== undefined;
        if (!data.name.trim() || (cartonMode ? (![data.cartons, data.quantityPerCarton, data.cartonPrice].every(Number.isFinite) || data.cartons <= 0 || data.quantityPerCarton <= 0 || data.cartonPrice < 0) : (!Number.isFinite(data.quantity) || data.quantity <= 0 || !Number.isFinite(data.unitCost) || data.unitCost < 0))) {
            ui.showToast('warning', 'Check stock quantity', cartonMode ? 'Enter cartons, pieces per carton, and carton price.' : 'Enter a positive quantity and valid piece cost.');
            return;
        }
        try {
            await inventoryApi.create(data);
            ui.closeModal();
            ui.showToast('success', 'Created', 'Item created');
            this.load();
        } catch (err) { ui.showToast('error', 'Error', err.message); }
    }

    async update() {
        const data = {
            name: document.getElementById('i-name').value.trim(),
            unitCost: Number(document.getElementById('i-cost').value),
            quantityPerCarton: document.getElementById('i-qpc').value === '' ? null : Number(document.getElementById('i-qpc').value),
            cartonPrice: document.getElementById('i-carton-price').value === '' ? null : Number(document.getElementById('i-carton-price').value),
            ...(this.canSetPrice() ? { sellingPrice: Number(document.getElementById('i-price').value) } : {}),
            expiryDate: document.getElementById('i-expiry')?.value || null,
            leadTimeDays: Number(document.getElementById('i-lead-time')?.value || 0),
            safetyStock: Number(document.getElementById('i-safety-stock')?.value || 0)
        };
        if (!data.name || !Number.isFinite(data.unitCost) || data.unitCost < 0 || (this.canSetPrice() && (!Number.isFinite(data.sellingPrice) || data.sellingPrice < 0)) || (data.quantityPerCarton !== null && (!Number.isFinite(data.quantityPerCarton) || data.quantityPerCarton <= 0)) || (data.cartonPrice !== null && (!Number.isFinite(data.cartonPrice) || data.cartonPrice < 0))) { ui.showToast('warning', 'Check item details', 'Enter valid cost, selling price, and carton values'); return; }
        try {
            await inventoryApi.update(this.editingId, data);
            ui.closeModal();
            ui.showToast('success', 'Saved', 'Inventory item updated');
            this.load();
        } catch (err) { ui.showToast('error', 'Could not save item', err.message); }
    }

    showImage(index) {
        const item = this.items[index];
        const image = item?.images?.[0];
        if (!item || !image) return;
        const editButton = this.canOperateStock() ? `<button class="btn btn-primary" onclick="pageInventory.showImageEdit(${index})"><i class="fas fa-edit"></i> Edit image</button>` : '';
        ui.showModal(`Item image — ${utils.escapeHtml(item.name)}`, `<div style="text-align:center"><img src="${image}" alt="${utils.escapeHtml(item.name)}" style="max-width:100%;max-height:65vh;object-fit:contain;border-radius:8px"></div>`, `<div class="flex justify-between"><button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button>${editButton}</div>`);
    }

    showImageEdit(index) {
        const item = this.items[index];
        if (!item || !this.canOperateStock()) return;
        ui.showModal(`Edit image — ${utils.escapeHtml(item.name)}`, `<div class="form-group"><label>Choose a new image</label><input type="file" id="inventory-image-edit" accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp" capture="environment"><small>JPG/JPEG, PNG, or WebP; maximum 5 MB.</small></div>`, `<div class="flex justify-between"><button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button><button class="btn btn-primary" onclick="pageInventory.saveImage(${index})">Save image</button></div>`);
    }

    async saveImage(index) {
        const item = this.items[index];
        try {
            const image = await utils.readImageFile('inventory-image-edit');
            if (!image) return ui.showToast('warning', 'Image required', 'Choose an image before saving.');
            await inventoryApi.update(item._id, { images: [image] });
            ui.closeModal(); ui.showToast('success', 'Image updated', 'The inventory image was saved.'); await this.load();
        } catch (err) { ui.showToast('error', 'Could not update image', err.message); }
    }

    showSetSellingPrice(index) {
        const item = this.items[index]; if (!item || !this.canSetPrice()) return;
        const content = `<p>Set the selling price for <strong>${utils.escapeHtml(item.name)}</strong>.</p><div class="form-group"><label>Selling price *</label><input type="number" id="i-selling-price" min="0" step="0.01" value="${Number(item.sellingPrice || 0)}" required></div>`;
        ui.showModal('Set selling price', content, `<button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button><button class="btn btn-primary" onclick="pageInventory.saveSellingPrice('${item._id}')">Save selling price</button>`);
    }

    async saveSellingPrice(id) {
        const input = document.getElementById('i-selling-price'); const value = Number(input?.value);
        if (!Number.isFinite(value) || value < 0) { ui.showToast('warning', 'Invalid price', 'Enter a valid selling price of zero or more'); return; }
        try {
            await inventoryApi.setSellingPrice(id, value);
            ui.closeModal(); ui.showToast('success', 'Price saved', 'The selling price was updated'); await this.load();
        } catch (err) { ui.showToast('error', 'Could not save selling price', err.message); }
    }
    async showTransferDetails(index) {
        const item = this.items[index]; if (!item) return;
        try {
            const result = await api.get(`/inventory/${item._id}/transfer-details`);
            const rows = (result.movements || []).map(m => `<tr><td>${ui.formatDate(m.timestamp || m.performedAt || m.createdAt)}</td><td>${utils.escapeHtml(m.type)}</td><td>${utils.escapeHtml(m.reason || '')}</td><td>${utils.escapeHtml(m.performedByName || '-')}</td><td>${m.quantity}</td></tr>`).join('');
            ui.showModal(`Recent stock movements: ${utils.escapeHtml(item.name)}`, `<div class="table-container"><table><thead><tr><th>Date</th><th>Type</th><th>Reason</th><th>By</th><th>Quantity</th></tr></thead><tbody>${rows || '<tr><td colspan="5">No movements found</td></tr>'}</tbody></table></div>`, '<button class="btn btn-secondary" onclick="ui.closeModal()">Close</button>');
        } catch (err) { ui.showToast('error','Could not load details',err.message); }
    }
    showAdjust(index) {
        const it = this.items[index];
        if (!it) return;
        const content = `
            <form id="adj-form">
                <p class="mb-3">Item: <strong>${it.name}</strong> | Current: <strong>${it.quantity} ${it.unit}</strong></p>
                <div class="form-group"><label>Adjustment (+/-) *</label><input type="number" id="a-qty" required step="0.01" placeholder="Positive to add, negative to remove"></div>
                <div class="form-group"><label>Reason *</label><textarea id="a-reason" required></textarea></div>
            </form>
        `;
        const footer = `
            <button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button>
            <button class="btn btn-warning" onclick="pageInventory.doAdjust('${it._id}')"><i class="fas fa-sliders-h"></i> Adjust</button>
        `;
        ui.showModal('Adjust Stock', content, footer);
    }

    async doAdjust(id) {
        try {
            const result = await inventoryApi.adjust(id, {
                adjustment: parseFloat(document.getElementById('a-qty').value),
                reason: document.getElementById('a-reason').value
            });
            ui.closeModal();
            ui.showToast(result.pendingApproval ? 'info' : 'success', result.pendingApproval ? 'Pending approval' : 'Adjusted', result.message || (result.pendingApproval ? 'A manager or employer must approve this adjustment.' : 'Stock adjusted'));
            this.load();
        } catch (err) { ui.showToast('error', 'Error', err.message); }
    }
}

const pageInventory = new InventoryPage();
