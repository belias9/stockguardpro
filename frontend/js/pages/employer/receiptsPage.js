class ReceiptsPage {
    constructor() { this.receipts = []; this.items = []; this.rows = []; this.receiptDraft = {}; this.saleBranches = []; }

    async render(container) {
        this.viewDate = new Date().toISOString().slice(0, 10);
        container.innerHTML = `
            <div class="card">
                <div class="card-header">
                    <h3><i class="fas fa-receipt"></i> Receipts</h3>
                    <div class="flex gap-2"><button class="btn btn-secondary" onclick="pageReceipts.changeDate(-1)">‹</button><input id="receipt-view-date" type="date" value="${this.viewDate}" onchange="pageReceipts.setDate(this.value)"><button class="btn btn-secondary" onclick="pageReceipts.changeDate(1)">›</button>${auth.user.activeRoles?.includes('cashier') ? '<button class="btn btn-warning" onclick="pageReceipts.closeTodaySession()">Close today\'s session</button>' : ''}<button class="btn btn-primary" onclick="pageReceipts.showCreate()"><i class="fas fa-plus"></i> New Receipt</button></div>
                </div>
                <div class="card-body"><div id="receipt-composer" class="hidden mb-4"></div><div id="rc-table">${ui.loader()}</div></div>
            </div>`;
        await this.load();
    }

    async load() {
        try {
            const res = await receiptsApi.list({ limit: 100, startDate: `${this.viewDate}T00:00:00`, endDate: `${this.viewDate}T23:59:59.999` });
            this.receipts = res.receipts || [];
            this.renderTable();
        } catch (err) { document.getElementById('rc-table').innerHTML = ui.errorState(err.message); }
    }

    renderTable() {
        const c = document.getElementById('rc-table');
        if (!this.receipts.length) { c.innerHTML = ui.emptyState('No receipts', 'fa-receipt'); return; }
        const headers = [
            { key: 'receiptId', label: 'ID', format: (v, row, index) => `<button class="btn btn-link p-0" onclick="pageReceipts.view(${index})" title="View receipt">${utils.escapeHtml(v || '')}</button>` },
            { key: 'receiptType', label: 'Type', format: (v, row) => v === 'refund' ? `<span class="status-badge warning">Refund${row.originalReceipt ? ` · ${utils.escapeHtml(row.originalReceipt.receiptId || row.originalReceipt)}` : ''}</span>` : 'Sale' },
            { key: 'customer', label: 'Customer', format: v => v?.name || 'Walk-in' },
            { key: 'totalAmount', label: 'Total', format: v => ui.formatCurrency(v) },
            { key: 'paymentStatus', label: 'Payment', format: v => ui.statusBadge(v || 'pending') },
            { key: 'createdAt', label: 'Date', format: v => ui.formatDate(v) }
        ];
        const actions = [
            { icon: 'fa-edit', title: 'Edit receipt / request approval', class: 'text-warning', condition: r => !['cancelled', 'refunded'].includes(r.status), handler: 'pageReceipts.edit' },
            { icon: 'fa-print', title: 'Print', class: 'text-primary', handler: 'pageReceipts.print' },
            { icon: 'fa-language', title: 'Translate / print language', class: 'text-info', handler: 'pageReceipts.translate' },
            ...(CONFIG.FEATURES.WHATSAPP ? [{ icon: 'fa-whatsapp', title: 'WhatsApp', class: 'text-success', handler: 'pageReceipts.sendWA' }] : []),
            { icon: 'fa-check', title: 'Confirm Payment', class: 'text-info',
              condition: r => r.paymentStatus === 'pending',
              handler: 'pageReceipts.confirmPay' }
        ];
        actions.push({ icon: 'fa-undo', title: 'Request refund', class: 'text-warning', condition: r => r.receiptType !== 'refund' && r.status === 'finalized', handler: 'pageReceipts.requestRefund' });
        actions.push({ icon: 'fa-check-double', title: 'Approve refund', class: 'text-success', condition: r => r.receiptType === 'refund' && r.refundWorkflow?.state === 'pending_approval' && (auth.user.role === 'employer' || auth.user.activeRoles?.includes('manager')), handler: 'pageReceipts.approveRefund' });
        actions.push({ icon: 'fa-box-open', title: 'Confirm goods returned', class: 'text-primary', condition: r => r.receiptType === 'refund' && r.refundWorkflow?.state === 'approved' && (auth.user.role === 'employer' || auth.user.activeRoles?.includes('manager')), handler: 'pageReceipts.confirmRefundReturn' });
        c.innerHTML = ui.generateTable(headers, this.receipts, { actions });
    }
    setDate(value) { if (!value) return; this.viewDate = value; this.load(); }
    changeDate(offset) { const date = new Date(`${this.viewDate}T12:00:00`); date.setDate(date.getDate() + offset); this.setDate(date.toISOString().slice(0, 10)); }
    async closeTodaySession() {
        if (!confirm('Close today\'s cashier session? The expected amount will be sent to the Employer or Manager for confirmation.')) return;
        try { await cashierApi.close({ notes: 'Closed from receipts page' }); ui.showToast('success', 'Session closed', 'The expected cash handover is now awaiting confirmation.'); } catch (err) { ui.showToast('error', 'Could not close session', err.message); }
    }

    async showCreate() {
        try {
            const crossBranch = auth.user?.role === 'employer' || auth.user?.activeRoles?.includes('manager') || auth.user?.delegatedPermissions?.some(p => p.enabled && p.key === 'receipts.create');
            this.saleBranches = crossBranch ? ((await branchesApi.list({ isActive: true })).branches || []) : [];
            const branchId = this.receiptDraft.branchId || auth.user?.branch || '';
            const [inv, locations, customerResult, taxResult] = await Promise.all([inventoryApi.list({ limit: 500, forSale: 'true', ...(branchId ? { branchId } : {}) }), inventoryApi.storeOptions(branchId ? { branchId } : {}), customersApi.list({ limit: 200 }), accountingApi.configuration().catch(() => ({ config: { taxRates: [] } }))]);
            this.items = inv.items || [];
            this.stores = locations.stores || [];
            this.customers = customerResult.customers || [];
            this.taxRates = taxResult.config?.taxRates || [];
            if (!this.items.length) { ui.showToast('warning', 'No items', 'Add inventory first'); return; }
            if (!this.stores.length) { ui.showToast('warning', 'No stores', 'Create an active store before making sales'); return; }
        this.rows = [{ itemId: '', qty: 1, price: 0, mode: 'pieces', qpc: 0 }];
        this.receiptDraft = { customerName: '', customerPhone: '', paymentMethod: 'cash', taxCode: '', branchId: branchId, storeId: this.stores[0]?._id || '' };
            this.renderCreateModal();
        } catch (err) { ui.showToast('error', 'Error', err.message); }
    }

    renderCreateModal() {
        const rowsHtml = this.rows.map((r, i) => `
            <div class="rc-row grid-4 gap-2 mb-2">
                <div class="form-group" style="min-width:280px"><label>Item</label>
                    <input list="receipt-items" value="${utils.escapeHtml(this.items.find(it=>it._id===r.itemId)?.name || '')}" placeholder="Search item name or code" onchange="pageReceipts.setItemSearch(${i}, this)" required style="width:100%;min-height:48px;font-size:1.05rem;padding:12px 14px;border-radius:8px">
                </div>
                <div class="form-group"><label>Sold as</label><select onchange="pageReceipts.setMode(${i}, this)"><option value="pieces" ${r.mode !== 'cartons' ? 'selected' : ''}>Pieces</option><option value="cartons" ${r.mode === 'cartons' ? 'selected' : ''}>Cartons</option></select></div>
                <div class="form-group"><label>${r.mode === 'cartons' ? 'Quantity (cartons)' : 'Quantity (pieces)'}</label><input type="number" value="${r.qty}" min="0.01" step="0.01" onchange="pageReceipts.setQty(${i}, this)"></div>
                <div class="form-group"><label>${r.mode === 'cartons' ? 'Price per carton' : 'Price per piece'}</label><input type="number" value="${r.price}" min="0" step="0.01" onchange="pageReceipts.setP(${i}, this)">${r.mode === 'cartons' ? `<small>${r.qpc > 0 ? `${r.qpc} pieces/carton` : 'Selected item has no carton configuration'}</small>` : ''}</div>
                <div class="form-group"><label>&nbsp;</label><button type="button" class="btn btn-danger btn-sm" onclick="pageReceipts.removeRow(${i})"><i class="fas fa-trash"></i></button></div>
            </div>`).join('');

        const content = `
            <form id="rc-form">
                <div class="grid-2 gap-3">
                    <div class="form-group"><label>Customer</label><input type="text" id="rc-cust" list="receipt-customers" value="${utils.escapeHtml(this.receiptDraft.customerName || '')}" placeholder="Type or choose customer" onchange="pageReceipts.selectCustomer(this)"><datalist id="receipt-customers">${(this.customers||[]).map(c=>`<option value="${utils.escapeHtml(c.name)}" data-phone="${utils.escapeHtml(c.phone||'')}">${utils.escapeHtml(c.phone||'')}</option>`).join('')}</datalist></div>
                    <div class="form-group"><label>Customer Phone</label><input type="tel" id="rc-phone" value="${utils.escapeHtml(this.receiptDraft.customerPhone || '')}" placeholder="+237..."></div>
                </div>
                ${this.saleBranches.length ? `<div class="form-group"><label>Sale branch *</label><select id="rc-branch" required onchange="pageReceipts.changeSaleBranch(this.value)">${this.saleBranches.map(b => `<option value="${b._id}" ${String(this.receiptDraft.branchId) === String(b._id) ? 'selected' : ''}>${utils.escapeHtml(b.name)} (${utils.escapeHtml(b.code)})</option>`).join('')}</select><small>Items and stores are limited to the selected branch.</small></div>` : ''}
                <div class="form-group"><label>Store Location *</label><select id="rc-store" required>${(this.stores || []).map(s => `<option value="${s._id}" ${String(this.receiptDraft.storeId) === String(s._id) ? 'selected' : ''}>${utils.escapeHtml(s.name)} (${utils.escapeHtml(s.code)})</option>`).join('')}</select></div>
                <h4 class="mb-2">Items</h4>
                <div id="rc-rows">${rowsHtml}</div>
                <button type="button" class="btn btn-secondary btn-sm mb-3" onclick="pageReceipts.addRow()">+ Add Item</button>
                <div class="form-group"><label>Payment Method *</label>
                    <select id="rc-method" required>
                        <option value="cash">Cash</option><option value="card">Card</option>
                        <option value="mobile_money">Mobile Money</option><option value="bank_transfer">Bank Transfer</option><option value="credit">Credit — customer pays later</option>
                    </select>
                </div>
                <div class="form-group"><label>Tax code</label><input id="rc-tax-code" list="receipt-tax-codes" placeholder="Optional, e.g. VAT"><datalist id="receipt-tax-codes">${(this.taxRates||[]).map(rate=>`<option value="${utils.escapeHtml(rate.code)}">${utils.escapeHtml(rate.name)} — ${rate.rate}%</option>`).join('')||'<option value="VAT">Standard VAT if configured</option>'}</datalist></div>
                <datalist id="receipt-items">${this.items.map(it => `<option value="${utils.escapeHtml(it.name)}" data-id="${it._id}" data-price="${it.sellingPrice || it.unitCost}" data-qpc="${it.quantityPerCarton || ''}">${utils.escapeHtml(it.itemCode)}</option>`).join('')}</datalist>
                <p class="text-lg"><strong>Total:</strong> <span id="rc-total" class="text-primary">${ui.formatCurrency(this.total())}</span></p><div class="flex justify-between mt-3"><button type="button" class="btn btn-secondary" onclick="pageReceipts.closeComposer()">Cancel</button><button type="button" class="btn btn-primary" onclick="pageReceipts.doCreate()"><i class="fas fa-receipt"></i> Create Receipt</button></div>
            </form>`;
        const composer=document.getElementById('receipt-composer'); composer.innerHTML=`<div class="card" style="max-width:1100px;margin:0 auto;border:2px solid var(--primary-color)"><div class="card-header"><h3><i class="fas fa-file-invoice"></i> New Receipt</h3><span class="text-secondary">Receipt actions</span></div><div class="card-body">${content}</div></div>`; composer.classList.remove('hidden');
        const method = document.getElementById('rc-method'); if (method) method.value = this.receiptDraft.paymentMethod || 'cash';
        const tax = document.getElementById('rc-tax-code'); if (tax) tax.value = this.receiptDraft.taxCode || '';
        composer.scrollIntoView({behavior:'smooth',block:'start'});
    }
    closeComposer(){const composer=document.getElementById('receipt-composer');if(composer){composer.innerHTML='';composer.classList.add('hidden');}}
    async changeSaleBranch(branchId) { this.captureReceiptDraft(); this.receiptDraft.branchId = branchId; this.receiptDraft.storeId = ''; await this.showCreate(); }

    total() { return this.rows.reduce((s, r) => s + (r.qty * r.price), 0); }
    captureReceiptDraft() {
        this.receiptDraft = {
            customerName: document.getElementById('rc-cust')?.value || this.receiptDraft.customerName || '',
            customerPhone: document.getElementById('rc-phone')?.value || this.receiptDraft.customerPhone || '',
            paymentMethod: document.getElementById('rc-method')?.value || this.receiptDraft.paymentMethod || 'cash',
            taxCode: document.getElementById('rc-tax-code')?.value || this.receiptDraft.taxCode || '',
            storeId: document.getElementById('rc-store')?.value || this.receiptDraft.storeId || this.stores?.[0]?._id || '',
            branchId: document.getElementById('rc-branch')?.value || this.receiptDraft.branchId || ''
        };
    }
    addRow() { this.captureReceiptDraft(); this.rows.push({ itemId: '', qty: 1, price: 0, mode: 'pieces', qpc: 0 }); this.renderCreateModal(); }
    removeRow(i) { this.captureReceiptDraft(); this.rows.splice(i, 1); if (!this.rows.length) this.rows.push({ itemId: '', qty: 1, price: 0, mode: 'pieces', qpc: 0 }); this.renderCreateModal(); }
    setItem(i, sel) { const o = sel.options[sel.selectedIndex]; this.rows[i].itemId = sel.value; this.rows[i].qpc = parseFloat(o.dataset.qpc) || 0; const piecePrice=parseFloat(o.dataset.price)||0; this.rows[i].price=this.rows[i].mode==='cartons'&&this.rows[i].qpc>0?piecePrice*this.rows[i].qpc:piecePrice; this.renderCreateModal(); }
    setItemSearch(i, input) { this.captureReceiptDraft(); const option=[...(document.getElementById('receipt-items')?.options||[])].find(item=>item.value.toLowerCase()===input.value.toLowerCase()); if(!option){this.rows[i].itemId='';return;} this.rows[i].itemId=option.dataset.id; this.rows[i].qpc=parseFloat(option.dataset.qpc)||0; const piecePrice=parseFloat(option.dataset.price)||0; this.rows[i].price=this.rows[i].mode==='cartons'&&this.rows[i].qpc>0?piecePrice*this.rows[i].qpc:piecePrice; this.renderCreateModal(); }
    selectCustomer(input) { this.receiptDraft.customerName = input.value || ''; const option=[...(document.getElementById('receipt-customers')?.options||[])].find(item=>item.value===input.value); if(option) { this.receiptDraft.customerPhone = option.dataset.phone || ''; document.getElementById('rc-phone').value=this.receiptDraft.customerPhone; } }
    setMode(i, select) { this.captureReceiptDraft(); const row=this.rows[i]; const old=row.mode; const qpc=Number(row.qpc||0); if(qpc>0&&old!==select.value&&row.price>0) row.price=select.value==='cartons'?row.price*qpc:row.price/qpc; row.mode = select.value; this.renderCreateModal(); }
    setQty(i, inp) { this.rows[i].qty = parseFloat(inp.value) || 1; document.getElementById('rc-total').textContent = ui.formatCurrency(this.total()); }
    setP(i, inp) { this.rows[i].price = parseFloat(inp.value) || 0; document.getElementById('rc-total').textContent = ui.formatCurrency(this.total()); }

    async doCreate() {
        const store = document.getElementById('rc-store')?.value?.trim();
        if (!store) { ui.showToast('warning', 'Validation', 'Store location required'); return; }
        const items = [];
        for (const row of this.rows) {
            if (!row.itemId || !Number.isFinite(Number(row.qty)) || Number(row.qty) <= 0 || !Number.isFinite(Number(row.price)) || Number(row.price) <= 0) { ui.showToast('warning', 'Validation', 'Complete every receipt item with a positive quantity and price'); return; }
            if (row.mode === 'cartons' && (!Number.isFinite(Number(row.qpc)) || Number(row.qpc) <= 0)) { ui.showToast('warning', 'Carton configuration missing', 'This inventory item has no pieces-per-carton value'); return; }
            items.push({ inventoryItem: row.itemId, quantity: row.mode === 'cartons' ? Number(row.qty) * Number(row.qpc) : Number(row.qty), unitPrice: row.mode === 'cartons' ? Number(row.price) / Number(row.qpc) : Number(row.price), ...(row.mode === 'cartons' ? { cartons: Number(row.qty), quantityPerCarton: Number(row.qpc), cartonPrice: Number(row.price) } : {}) });
        }
        if (!items.length) { ui.showToast('warning', 'Validation', 'Add at least one item'); return; }
        try {
            await receiptsApi.create({
                items,
                paymentMethod: document.getElementById('rc-method').value,
                storeId: store,
                storeLocation: document.getElementById('rc-store').selectedOptions[0]?.textContent || '',
                taxCode: document.getElementById('rc-tax-code').value.trim().toUpperCase(),
                customer: { name: document.getElementById('rc-cust').value || 'Walk-in Customer', phone: document.getElementById('rc-phone').value }
            });
            this.closeComposer(); ui.showToast('success', 'Created', 'Receipt created'); this.load();
        } catch (err) { ui.showToast('error', 'Error', err.message); }
    }

    async print(index) {
        return this.printInLanguage(index, i18n?.language || 'en');
    }

    translate(index) {
        const language = prompt('Receipt language (en or fr):', i18n?.language || 'en');
        if (language) return this.printInLanguage(index, language.toLowerCase().startsWith('fr') ? 'fr' : 'en');
    }

    async printInLanguage(index, language) {
        const r = this.receipts[index];
        if (!r) return;
        const w = window.open('', '_blank');
        if (!w) { ui.showToast('warning', 'Print blocked', 'Allow pop-ups to print this receipt'); return; }
        try {
            const res = await fetch(`${CONFIG.API_BASE_URL}/receipts/${r.id || r._id}/print?language=${encodeURIComponent(language)}`, {
                headers: auth.getAuthHeaders()
            });
            if (!res.ok) throw new Error(await res.text() || 'Receipt could not be loaded');
            const html = await res.text();
            // The print HTML is returned by the API but written into a popup
            // whose base origin is the frontend. Rebase its relative logo URL
            // to the backend so LAN clients can load the image.
            const printDocument = new DOMParser().parseFromString(html, 'text/html');
            const logo = printDocument.querySelector('img.logo');
            if (logo?.getAttribute('src')) {
                logo.src = utils.resolveAssetUrl(logo.getAttribute('src'));
            }
            w.document.write(`<!DOCTYPE html>${printDocument.documentElement.outerHTML}`);
            w.document.close();
        } catch (err) { w.close(); ui.showToast('error', 'Print failed', err.message); }
    }

    async sendWA(index) {
        const r = this.receipts[index];
        if (!r) return;
        try {
            const res = await receiptsApi.sendWhatsApp(r.id || r._id);
            ui.showToast(res.success ? 'success' : 'warning', 'WhatsApp', res.message || 'Sent');
        } catch (err) { ui.showToast('error', 'Error', err.message); }
    }
    view(index) {
        const r = this.receipts[index]; if (!r) return;
        const rows = (r.items || []).map(i => `<tr><td>${utils.escapeHtml(i.itemName || i.itemCode || '')}</td><td>${i.quantity} ${utils.escapeHtml(i.unit || '')}</td><td>${ui.formatCurrency(i.unitPrice)}</td><td>${ui.formatCurrency(i.totalPrice)}</td></tr>`).join('');
        ui.showModal(`Receipt ${utils.escapeHtml(r.receiptId || '')}`, `<p><strong>Customer:</strong> ${utils.escapeHtml(r.customer?.name || 'Walk-in')} ${r.customer?.phone ? `· ${utils.escapeHtml(r.customer.phone)}` : ''}</p><p><strong>Status:</strong> ${r.status} · <strong>Payment:</strong> ${r.paymentStatus}</p><div class="table-container"><table><thead><tr><th>Item</th><th>Quantity</th><th>Unit price</th><th>Total</th></tr></thead><tbody>${rows}</tbody></table></div><p class="text-right font-bold mt-2">Total: ${ui.formatCurrency(r.totalAmount)}</p>`, `<button class="btn btn-secondary" onclick="ui.closeModal()">Close</button>${r.status === 'draft' && r.paymentStatus === 'pending' ? `<button class="btn btn-primary" onclick="ui.closeModal();pageReceipts.edit(${index})">Edit draft</button>` : ''}`);
    }

    confirmPay(index) {
        const r = this.receipts[index];
        ui.confirm('Confirm Payment', `Confirm ${ui.formatCurrency(r.totalAmount)}?`, async () => {
            try { await receiptsApi.confirmPayment(r.id || r._id, { notes: 'Confirmed' }); ui.showToast('success', 'Confirmed', 'Payment confirmed'); this.load(); }
            catch (err) { ui.showToast('error', 'Error', err.message); }
        });
    }
    requestRefund(index) { const receipt=this.receipts[index]; if(!receipt)return; const reason=prompt('Reason for refund:','Customer returned goods'); if(!reason)return; receiptsApi.requestRefund(receipt.id||receipt._id,{reason}).then(()=>{ui.showToast('success','Refund requested','A manager must approve this refund before goods are received.');this.load();}).catch(err=>ui.showToast('error','Refund request failed',err.message)); }
    approveRefund(index) { const receipt=this.receipts[index]; if(!receipt)return; receiptsApi.approveRefund(receipt.id||receipt._id).then(()=>{ui.showToast('success','Refund approved','The source branch must confirm the returned goods.');this.load();}).catch(err=>ui.showToast('error','Refund approval failed',err.message)); }
    confirmRefundReturn(index) { const receipt=this.receipts[index]; if(!receipt)return; if(!confirm('Confirm that the goods were physically returned to the source location?'))return; receiptsApi.confirmRefundReturn(receipt.id||receipt._id).then(()=>{ui.showToast('success','Return confirmed','Stock was restored and the original receipt was marked refunded.');this.load();}).catch(err=>ui.showToast('error','Return confirmation failed',err.message)); }
    edit(index) {
        const receipt = this.receipts[index];
        if (!receipt || ['cancelled', 'refunded'].includes(receipt.status)) return;
        const content = `<p class="text-secondary">Only customer and payment details can be changed on an existing draft. Item and stock changes require cancelling this draft and creating a new receipt.</p><div class="form-group"><label>Customer name</label><input id="edit-rc-cust" value="${utils.escapeHtml(receipt.customer?.name || '')}"></div><div class="form-group"><label>Customer phone</label><input id="edit-rc-phone" value="${utils.escapeHtml(receipt.customer?.phone || '')}"></div><div class="form-group"><label>Payment method</label><select id="edit-rc-method">${['cash','card','mobile_money','bank_transfer','credit','mixed'].map(method => `<option value="${method}" ${receipt.paymentMethod === method ? 'selected' : ''}>${method.replace('_',' ')}</option>`).join('')}</select></div>`;
        ui.showModal('Edit draft receipt', content, `<button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button><button class="btn btn-primary" onclick="pageReceipts.saveEdit('${receipt.id || receipt._id}')">Save changes</button>`);
    }
    async saveEdit(id) {
        try { const result = await receiptsApi.update(id, { customer: { name: document.getElementById('edit-rc-cust').value, phone: document.getElementById('edit-rc-phone').value }, paymentMethod: document.getElementById('edit-rc-method').value }); ui.closeModal(); ui.showToast(result.pendingApproval ? 'info' : 'success', result.pendingApproval ? 'Approval requested' : 'Receipt updated', result.message || 'Receipt changes saved'); await this.load(); }
        catch (err) { ui.showToast('error', 'Could not edit receipt', err.message); }
    }
}
const pageReceipts = new ReceiptsPage();
