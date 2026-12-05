class SalesPage {
    constructor() { this.receipts = []; }
    async render(container) {
        this.viewDate = new Date().toISOString().slice(0, 10);
        container.innerHTML = `
            <div class="card">
                <div class="card-header">
                    <h3><i class="fas fa-receipt"></i> My Sales</h3>
                    <div class="flex gap-2"><button class="btn btn-secondary" onclick="pageSales.changeDate(-1)">‹</button><input id="sales-view-date" type="date" value="${this.viewDate}" onchange="pageSales.setDate(this.value)"><button class="btn btn-secondary" onclick="pageSales.changeDate(1)">›</button><button class="btn btn-primary" onclick="pageSales.showCreate()"><i class="fas fa-plus"></i> New Receipt</button></div>
                </div>
                <div class="card-body"><div id="sales-composer" class="hidden mb-4"></div><div id="sales-table">${ui.loader()}</div></div>
            </div>`;
        await this.load();
    }
    async load() {
        try {
            const res = await receiptsApi.list({ limit: 100, startDate: `${this.viewDate}T00:00:00`, endDate: `${this.viewDate}T23:59:59.999` });
            this.receipts = res.receipts || [];
            const c = document.getElementById('sales-table');
            if (!this.receipts.length) { c.innerHTML = ui.emptyState('No sales yet', 'fa-receipt'); return; }
            const headers = [
                { key: 'receiptId', label: 'Receipt', format: (v, row, index) => `<button class="btn btn-link p-0" onclick="pageSales.edit(${index})" title="Open receipt for editing">${utils.escapeHtml(v || '')}</button>` },
                { key: 'customer', label: 'Customer', format: v => v?.name || '-' },
                { key: 'totalAmount', label: 'Total', format: v => ui.formatCurrency(v) },
                { key: 'paymentStatus', label: 'Payment', format: v => ui.statusBadge(v || 'pending') }
            ];
            c.innerHTML = ui.generateTable(headers, this.receipts, { actions: [{ icon: 'fa-edit', title: 'Edit unpaid draft', class: 'text-warning', condition: r => r.status === 'draft' && r.paymentStatus === 'pending', handler: 'pageSales.edit' }] });
        } catch (err) { document.getElementById('sales-table').innerHTML = ui.errorState(err.message); }
    }
    setDate(value) { if (!value) return; this.viewDate = value; this.load(); }
    changeDate(offset) { const date = new Date(`${this.viewDate}T12:00:00`); date.setDate(date.getDate() + offset); this.setDate(date.toISOString().slice(0, 10)); }
    async showCreate() {
        const [inv, locations, customerResult, accountingConfig] = await Promise.all([inventoryApi.list({ limit: 100, forSale: true }), inventoryApi.storeOptions(), customersApi.list({ limit: 200 }), accountingApi.configuration().catch(() => ({ config: { taxRates: [] } }))]);
        const items = inv.items || [];
        const stores = locations.stores || [];
        const customers = customerResult.customers || [];
        const taxRates = accountingConfig.config?.taxRates || [];
        this.saleItems = items;
        this.saleCustomers = customers;
        if (!stores.length) { ui.showToast('warning', 'No stores', 'Create an active store in this branch before making sales'); return; }
        const content = `
            <form id="sl-form">
                    <div class="grid-2 gap-3">
                    <div class="form-group"><label>Customer</label><input type="text" id="s-cust" list="sales-customers" placeholder="Type a name or choose a customer" oninput="pageSales.selectCustomer(this)"><datalist id="sales-customers">${customers.map(c=>`<option value="${utils.escapeHtml(c.name)}" data-phone="${utils.escapeHtml(c.phone||'')}" data-id="${c._id||c.id}">${utils.escapeHtml(c.phone||'')}</option>`).join('')}</datalist></div>
                    <div class="form-group"><label>Customer Phone</label><input type="tel" id="s-phone" placeholder="Filled from selected customer"></div>
                </div>
                <div class="form-group"><label>Store Location *</label><select id="s-store" required>${stores.map(s => `<option value="${s._id}">${utils.escapeHtml(s.name)} (${utils.escapeHtml(s.code)})</option>`).join('')}</select></div>
                <div id="s-items"><div class="sale-item card p-2 mb-2">
                    <div class="grid-2 gap-2"><div class="form-group"><label>Item *</label><input class="s-item-search" list="sales-items" required placeholder="Type item name or code" onchange="pageSales.selectItem(this)"><input type="hidden" class="s-item"><datalist id="sales-items">${items.map(i => `<option value="${utils.escapeHtml(i.name)} (${utils.escapeHtml(i.itemCode)})" data-id="${i._id}" data-price="${i.sellingPrice || 0}" data-qpc="${i.quantityPerCarton || ''}">${ui.formatCurrency(i.sellingPrice || 0)}</option>`).join('')}</datalist></div><div class="form-group"><label>Sold as</label><select class="s-mode" onchange="pageSales.toggleMode(this)"><option value="pieces">Pieces</option><option value="cartons">Cartons</option></select></div></div>
                    <div class="grid-3 gap-2"><div class="form-group"><label class="s-qty-label">Quantity (pieces) *</label><input type="number" class="s-qty" required min="0.01" step="0.01" value="1"></div><div class="form-group hidden s-qpc-wrap"><label>Pieces/carton</label><input type="number" class="s-qpc" readonly></div><div class="form-group"><label class="s-price-label">Price per piece *</label><input type="number" class="s-price" required min="0" step="0.01"></div></div>
                </div></div>
                <button type="button" class="btn btn-secondary btn-sm" onclick="pageSales.addRow()">+ Add item</button>
                <div class="form-group"><label>Payment *</label><select id="s-method" required>
                    <option value="cash">Cash</option><option value="card">Card</option><option value="mobile_money">Mobile Money</option><option value="bank_transfer">Bank Transfer</option><option value="credit">Credit — customer pays later</option>
                </select></div><div class="form-group"><label>Tax code</label><input id="s-tax-code" list="sales-tax-codes" placeholder="Optional, e.g. VAT"><datalist id="sales-tax-codes">${taxRates.map(rate=>`<option value="${utils.escapeHtml(rate.code)}">${utils.escapeHtml(rate.name)} — ${rate.rate}%</option>`).join('')||'<option value="VAT">Standard VAT if configured</option>'}</datalist></div>
                <div class="flex justify-between items-center mt-3"><button type="button" class="btn btn-secondary" onclick="pageSales.closeComposer()">Cancel</button><button type="button" class="btn btn-primary" onclick="pageSales.create()"><i class="fas fa-receipt"></i> Create receipt</button></div>
            </form>`;
        const composer=document.getElementById('sales-composer');
        composer.innerHTML=`<div class="card" style="max-width:900px;margin:0 auto;border:2px solid var(--primary-color)"><div class="card-header"><h3><i class="fas fa-file-invoice"></i> New receipt</h3><span class="text-secondary">Receipt actions</span></div><div class="card-body">${content}</div></div>`;
        composer.classList.remove('hidden'); composer.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    closeComposer(){ const composer=document.getElementById('sales-composer'); if(composer){composer.innerHTML='';composer.classList.add('hidden');} }
    selectCustomer(input) { const option=[...(document.getElementById('sales-customers')?.options||[])].find(item=>item.value===input.value); if(option) document.getElementById('s-phone').value=option.dataset.phone||''; }
    selectItem(input) { const option=[...(document.getElementById('sales-items')?.options||[])].find(item=>item.value===input.value); const row=input.closest('.sale-item'); if(!option){row.querySelector('.s-item').value='';return;} row.querySelector('.s-item').value=option.dataset.id; row.querySelector('.s-qpc').value=option.dataset.qpc||''; const piecePrice=Number(option.dataset.price||0); row.querySelector('.s-price').value=row.querySelector('.s-mode').value==='cartons'&&Number(option.dataset.qpc)>0?piecePrice*Number(option.dataset.qpc):piecePrice; this.toggleMode(row.querySelector('.s-mode'),true); }
    toggleMode(select, fromItem=false) { const row = select.closest('.sale-item'); const cartons = select.value === 'cartons'; const qpc=Number(row.querySelector('.s-qpc').value||0); if(!fromItem&&qpc>0){const old=row.dataset.mode||'pieces';if(old!==select.value&&Number(row.querySelector('.s-price').value)>0)row.querySelector('.s-price').value=cartons?Number(row.querySelector('.s-price').value)*qpc:Number(row.querySelector('.s-price').value)/qpc;} row.dataset.mode=select.value; row.querySelector('.s-qty-label').textContent = cartons ? 'Quantity (cartons) *' : 'Quantity (pieces) *'; row.querySelector('.s-price-label').textContent = cartons ? 'Price per carton *' : 'Price per piece *'; row.querySelector('.s-qpc-wrap').classList.toggle('hidden', !cartons); }
    addRow() { const first = document.querySelector('.sale-item'); const row = first.cloneNode(true); row.querySelector('.s-item-search').value = ''; row.querySelector('.s-item').value = ''; row.querySelector('.s-qty').value = 1; row.querySelector('.s-price').value = ''; row.querySelector('.s-qpc').value = ''; row.querySelector('.s-mode').value = 'pieces'; row.querySelector('.s-qpc-wrap').classList.add('hidden'); row.querySelector('.s-qty-label').textContent = 'Quantity (pieces) *'; document.getElementById('s-items').appendChild(row); }
    async create() {
        const items = [];
        for (const row of document.querySelectorAll('.sale-item')) {
            const itemId = row.querySelector('.s-item').value; const qty = Number(row.querySelector('.s-qty').value); const price = Number(row.querySelector('.s-price').value); const mode = row.querySelector('.s-mode').value; const qpc = Number(row.querySelector('.s-qpc').value);
            if (!itemId || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price <= 0 || (mode === 'cartons' && (!Number.isFinite(qpc) || qpc <= 0))) { ui.showToast('warning', 'Validation', 'Complete every sale item, including a positive price and carton details.'); return; }
            items.push({ inventoryItem: itemId, quantity: mode === 'cartons' ? qty * qpc : qty, unitPrice: mode === 'cartons' ? price / qpc : price, ...(mode === 'cartons' ? { cartons: qty, quantityPerCarton: qpc, cartonPrice: price } : {}) });
        }
        try {
            await receiptsApi.create({
                items,
                paymentMethod: document.getElementById('s-method').value,
                storeId: document.getElementById('s-store').value,
                storeLocation: document.getElementById('s-store').selectedOptions[0]?.textContent || '',
                taxCode: document.getElementById('s-tax-code').value.trim().toUpperCase(),
                customer: { name: document.getElementById('s-cust').value || 'Walk-in Customer', phone: document.getElementById('s-phone').value, customerId: [...(document.getElementById('sales-customers')?.options||[])].find(option=>option.value===document.getElementById('s-cust').value)?.dataset.id || null }
            });
            this.closeComposer(); ui.showToast('success', 'Created', 'Receipt created'); this.load();
        } catch (err) { ui.showToast('error', 'Error', err.message); }
    }
    edit(index) {
        const receipt = this.receipts[index];
        if (!receipt || receipt.status !== 'draft' || receipt.paymentStatus !== 'pending') return;
        const content = `<p class="text-secondary">Only customer and payment details can be changed on an existing draft.</p><div class="form-group"><label>Customer name</label><input id="sales-edit-cust" value="${utils.escapeHtml(receipt.customer?.name || '')}"></div><div class="form-group"><label>Customer phone</label><input id="sales-edit-phone" value="${utils.escapeHtml(receipt.customer?.phone || '')}"></div><div class="form-group"><label>Payment method</label><select id="sales-edit-method">${['cash','card','mobile_money','bank_transfer','credit','mixed'].map(method => `<option value="${method}" ${receipt.paymentMethod === method ? 'selected' : ''}>${method.replace('_',' ')}</option>`).join('')}</select></div>`;
        ui.showModal('Edit draft receipt', content, `<button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button><button class="btn btn-primary" onclick="pageSales.saveEdit('${receipt.id || receipt._id}')">Save changes</button>`);
    }
    async saveEdit(id) {
        try { await receiptsApi.update(id, { customer: { name: document.getElementById('sales-edit-cust').value, phone: document.getElementById('sales-edit-phone').value }, paymentMethod: document.getElementById('sales-edit-method').value }); ui.closeModal(); ui.showToast('success', 'Receipt updated', 'Draft receipt changes saved'); await this.load(); }
        catch (err) { ui.showToast('error', 'Could not edit receipt', err.message); }
    }
}
const pageSales = new SalesPage();
