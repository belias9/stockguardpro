class ShopBuyerPage {
    constructor() { this.preRecords = []; }
    async render(container) {
        container.innerHTML = `
            <div class="card">
                <div class="card-header">
                    <h3><i class="fas fa-shopping-cart"></i> My Purchases</h3>
                    <button class="btn btn-primary" onclick="pageShopBuyer.showCreate()"><i class="fas fa-plus"></i> Record Purchase</button>
                </div>
                <div class="card-body"><div id="sb-table">${ui.loader()}</div></div>
            </div>`;
        await this.load();
    }
    async load() {
        try {
            const res = await preRecordApi.list({ limit: 100 });
            this.preRecords = res.preRecords || [];
            const c = document.getElementById('sb-table');
            if (!this.preRecords.length) { c.innerHTML = ui.emptyState('No purchases yet', 'fa-shopping-cart'); return; }
            const headers = [
                { key: 'preRecordId', label: 'ID' },
                { key: 'totalItems', label: 'Items' },
                { key: 'totalCost', label: 'Cost', format: v => ui.formatCurrency(v) },
                { key: 'status', label: 'Status', format: v => ui.statusBadge(v) },
                { key: 'purchaseDate', label: 'Date', format: v => ui.formatDate(v) }
            ];
            c.innerHTML = ui.generateTable(headers, this.preRecords, {});
        } catch (err) { document.getElementById('sb-table').innerHTML = ui.errorState(err.message); }
    }
    async showCreate() {
        const whRes = auth.user.role === 'employer' ? await warehousesApi.list({}) : await preRecordApi.options();
        const whs = whRes.warehouses || [];
        const content = `
            <form id="sb-form">
                <div class="form-group"><label>Warehouse *</label><select id="sb-wh" required>${whs.map(w => `<option value="${w._id}">${w.name}</option>`).join('')}</select></div>
                <div class="form-group"><label>Supplier</label><input type="text" id="sb-supp"></div>
                <div id="sb-items">
                    <div class="sb-item grid-4 gap-2 mb-2">
                        <div class="form-group"><label>Code</label><input type="text" class="p-code"></div>
                        <div class="form-group"><label>Name</label><input type="text" class="p-name"></div>
                        <div class="form-group"><label>Sold as</label><select class="p-mode"><option value="pieces">Pieces</option><option value="cartons">Cartons</option></select></div>
                        <div class="form-group"><label>Qty / cartons</label><input type="number" class="p-qty" min="0"></div>
                        <div class="form-group p-carton-fields hidden"><label>Pieces per carton</label><input type="number" class="p-qpc" min="0.01" step="0.01"></div>
                        <div class="form-group p-carton-fields hidden"><label>Carton price</label><input type="number" class="p-carton-price" min="0" step="0.01"></div>
                        <div class="form-group"><label>Cost</label><input type="number" class="p-cost" step="0.01"></div>
                    </div>
                </div>
                <button type="button" class="btn btn-secondary btn-sm" onclick="pageShopBuyer.addRow()">+ Add Item</button>
                <div class="form-group mt-3"><label>Photograph receipt *</label><input type="file" id="sb-img" accept="image/*" capture="environment" required><small>JPEG, PNG, or WebP; maximum 800 KB.</small></div>
            </form>`;
        const footer = `<button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button><button class="btn btn-primary" onclick="pageShopBuyer.create()">Save</button>`;
        ui.showModal('New Purchase', content, footer);
        this.bindCartonRows();
    }
    addRow() {
        const c = document.getElementById('sb-items');
        const row = document.createElement('div');
        row.className = 'sb-item grid-4 gap-2 mb-2';
        row.innerHTML = `<div class="form-group"><label>Code (optional)</label><input type="text" class="p-code"></div><div class="form-group"><label>Name</label><input type="text" class="p-name"></div><div class="form-group"><label>Sold as</label><select class="p-mode"><option value="pieces">Pieces</option><option value="cartons">Cartons</option></select></div><div class="form-group"><label>Qty / cartons</label><input type="number" class="p-qty" min="0"></div><div class="form-group p-carton-fields hidden"><label>Pieces per carton</label><input type="number" class="p-qpc" min="0.01" step="0.01"></div><div class="form-group p-carton-fields hidden"><label>Carton price</label><input type="number" class="p-carton-price" min="0" step="0.01"></div><div class="form-group"><label>Piece cost</label><input type="number" class="p-cost" step="0.01"></div>`;
        c.appendChild(row);
        this.bindCartonRows();
    }
    bindCartonRows() {
        document.querySelectorAll('.p-mode').forEach(select => {
            if (select.dataset.bound) return;
            select.dataset.bound = 'true';
            select.addEventListener('change', () => {
                const row = select.closest('.sb-item');
                row.querySelectorAll('.p-carton-fields').forEach(el => el.classList.toggle('hidden', select.value !== 'cartons'));
                row.querySelector('.p-cost').disabled = select.value === 'cartons';
            });
        });
    }
    async create() {
        const items = [];
        for (const row of document.querySelectorAll('.sb-item')) {
            const code = row.querySelector('.p-code').value;
            const name = row.querySelector('.p-name').value;
            const qty = parseFloat(row.querySelector('.p-qty').value) || 0;
            const mode = row.querySelector('.p-mode')?.value || 'pieces';
            const cost = parseFloat(row.querySelector('.p-cost').value) || 0;
            if (name && qty > 0) {
                const qpc = parseFloat(row.querySelector('.p-qpc')?.value) || 0;
                const cartonPrice = parseFloat(row.querySelector('.p-carton-price')?.value) || 0;
                if (mode === 'cartons' && (!qpc || !cartonPrice)) { ui.showToast('warning','Carton details required','Enter pieces per carton and carton price'); return; }
                items.push({ itemCode: code.toUpperCase(), itemName: name, category: 'other', unit: 'pieces', quantity: mode === 'pieces' ? qty : undefined, cartons: mode === 'cartons' ? qty : undefined, quantityPerCarton: mode === 'cartons' ? qpc : undefined, cartonPrice: mode === 'cartons' ? cartonPrice : undefined, unitCost: cost });
            }
        }
        if (!items.length) { ui.showToast('warning', 'Validation', 'Add at least one item'); return; }
        try {
            const receiptImageUrl = await utils.readImageFile('sb-img');
            if (!receiptImageUrl) { ui.showToast('warning', 'Receipt required', 'Take or choose a receipt photo'); return; }
            await preRecordApi.create({ warehouseId: document.getElementById('sb-wh').value, items, receiptImageUrl, supplier: { name: document.getElementById('sb-supp').value } });
            ui.closeModal(); ui.showToast('success', 'Created', 'Purchase recorded'); this.load();
        } catch (err) { ui.showToast('error', 'Error', err.message); }
    }
}
const pageShopBuyer = new ShopBuyerPage();
