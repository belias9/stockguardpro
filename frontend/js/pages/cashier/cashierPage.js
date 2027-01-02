class CashierPage {
    constructor() { this.pending = []; }
    async render(container) {
        container.innerHTML = `
            <div class="stats-grid mb-4" id="cash-stats">${ui.loader()}</div>
            <div class="card">
                <div class="card-header"><h3><i class="fas fa-money-bill"></i> Pending Payments</h3><button class="btn btn-secondary" onclick="pageCashier.closeSession()">Close today's session</button></div>
                <div class="card-body"><div id="cash-table">${ui.loader()}</div></div>
            </div>`;
        container.insertAdjacentHTML('beforeend', `<div class="card mt-4"><div class="card-header"><h3><i class="fas fa-file-invoice"></i> Purchase Receipts</h3></div><div class="card-body"><p class="text-secondary">Read-only purchase records and supplier receipts for verification.</p><div id="cash-purchase-receipts">${ui.loader()}</div></div></div>`);
        container.insertAdjacentHTML('beforeend', `<div class="card mt-4"><div class="card-header"><h3><i class="fas fa-wallet"></i> Approved branch expenses awaiting payment confirmation</h3></div><div class="card-body"><p class="text-secondary">Confirm only expenses you personally paid from the branch cash. Confirming one deducts it from today’s cash handover.</p><div id="cash-expenses">${ui.loader()}</div></div></div>`);
        await this.loadSession();
        await Promise.all([this.loadPending(), this.loadPurchaseReceipts(), this.loadExpenses()]);
    }
    async loadSession() {
        try {
            const res = await cashierApi.getSession();
            const s = res.session || {};
            const closed = s.status === 'closed';
            this.sessionClosed = closed;
            const paymentMethods = s.summary?.paymentMethods || s.totals?.paymentMethods || {};
            document.getElementById('cash-stats').innerHTML = `
                <div class="stat-card"><div class="stat-icon primary"><i class="fas fa-receipt"></i></div><div class="stat-content"><div class="stat-value">${s.totals?.transactionCount || 0}</div><div class="stat-label">Transactions</div></div></div>
                <div class="stat-card"><div class="stat-icon success"><i class="fas fa-money-bill"></i></div><div class="stat-content"><div class="stat-value">${ui.formatCurrency(s.totals?.totalReceived || 0)}</div><div class="stat-label">Received</div></div></div>
                <div class="stat-card"><div class="stat-icon primary"><i class="fas fa-chart-line"></i></div><div class="stat-content"><div class="stat-value">${ui.formatCurrency(s.summary?.totalSales || 0)}</div><div class="stat-label">Total confirmed sales</div></div></div>
                <div class="stat-card"><div class="stat-icon warning"><i class="fas fa-file-invoice-dollar"></i></div><div class="stat-content"><div class="stat-value">${ui.formatCurrency(s.summary?.totalExpenses || 0)}</div><div class="stat-label">Approved expenses</div></div></div>
                <div class="stat-card"><div class="stat-icon warning"><i class="fas fa-hand-holding-usd"></i></div><div class="stat-content"><div class="stat-value">${ui.formatCurrency(s.totals?.totalReceived || 0)}</div><div class="stat-label">Handover total</div></div></div>
                <div class="stat-card"><div class="stat-icon warning"><i class="fas fa-exclamation-triangle"></i></div><div class="stat-content"><div class="stat-value">${s.totals?.disputedCount || 0}</div><div class="stat-label">Disputed</div></div></div>`;
            document.getElementById('cash-stats').insertAdjacentHTML('beforeend', `<div class="stat-card"><div class="stat-icon success"><i class="fas fa-money-bill-wave"></i></div><div class="stat-content"><div class="stat-value">${ui.formatCurrency(paymentMethods.cash || 0)}</div><div class="stat-label">Cash</div></div></div><div class="stat-card"><div class="stat-icon primary"><i class="fas fa-mobile-alt"></i></div><div class="stat-content"><div class="stat-value">${ui.formatCurrency(paymentMethods.mobile_money || 0)}</div><div class="stat-label">Mobile money</div></div></div><div class="stat-card"><div class="stat-icon primary"><i class="fas fa-university"></i></div><div class="stat-content"><div class="stat-value">${ui.formatCurrency(paymentMethods.bank_transfer || 0)}</div><div class="stat-label">Bank transfer</div></div></div><div class="stat-card"><div class="stat-icon warning"><i class="fas fa-credit-card"></i></div><div class="stat-content"><div class="stat-value">${ui.formatCurrency(paymentMethods.credit || 0)}</div><div class="stat-label">Credit</div></div></div>`);
            const closeButton = document.querySelector('#cash-stats')?.closest('.page-content')?.querySelector('button[onclick="pageCashier.closeSession()"]') || document.querySelector('button[onclick="pageCashier.closeSession()"]');
            if (closeButton) { closeButton.disabled = closed; closeButton.textContent = closed ? 'Session closed' : "Close today's session"; }
            if (closed) document.getElementById('cash-table').innerHTML = '<div class="alert alert-info">This cashier session is closed. Only the employer can reopen it.</div>';
        } catch {}
    }
    async loadPending() {
        try {
            if (this.sessionClosed) {
                const c = document.getElementById('cash-table');
                if (c) c.innerHTML = '<div class="alert alert-info">This cashier session is closed. Only the employer can reopen it.</div>';
                return;
            }
            const res = await cashierApi.getPending();
            this.pending = res.receipts || [];
            const c = document.getElementById('cash-table');
            if (!this.pending.length) { c.innerHTML = ui.emptyState('No pending payments', 'fa-check-circle'); return; }
            const headers = [
                { key: 'receiptId', label: 'Receipt' },
                { key: 'totalAmount', label: 'Amount', format: v => ui.formatCurrency(v) },
                { key: 'paymentMethod', label: 'Method' },
                { key: 'previousConfirmation', label: 'Previous confirmation', format: v => v?.confirmedByName ? `${utils.escapeHtml(v.confirmedByName)}${v.confirmedAt ? ` · ${ui.formatDate(v.confirmedAt)}` : ''}` : 'Pending cashier confirmation' }
            ];
            const actions = [
                { icon: 'fa-check-double', title: 'Confirm / reconfirm', class: 'text-success', handler: 'pageCashier.confirm' },
                { icon: 'fa-times', title: 'Dispute', class: 'text-danger', handler: 'pageCashier.dispute' }
            ];
            c.innerHTML = ui.generateTable(headers, this.pending, { actions });
        } catch (err) { document.getElementById('cash-table').innerHTML = ui.errorState(err.message); }
    }
    async loadPurchaseReceipts() {
        try {
            const result = await preRecordApi.list({ limit: 100 });
            const records = result.preRecords || [];
            const box = document.getElementById('cash-purchase-receipts');
            if (!records.length) { box.innerHTML = ui.emptyState('No purchase receipts', 'fa-file-invoice'); return; }
            box.innerHTML = `<div class="table-container"><table><thead><tr><th>Record</th><th>Type</th><th>Entered by</th><th>Warehouse</th><th>Amount</th><th>Status</th><th>Paid by cashier</th><th>Receipt</th></tr></thead><tbody>${records.map(record => `<tr><td>${utils.escapeHtml(record.preRecordId || '')}</td><td>${record.entryType === 'direct_stock' ? 'Direct stock entry' : 'Purchase record'}</td><td>${utils.escapeHtml(record.buyerName || '')}</td><td>${utils.escapeHtml(record.warehouse?.name || '')}</td><td>${ui.formatCurrency(record.totalCost || 0)}</td><td>${ui.statusBadge(record.status)}</td><td>${record.paymentConfirmation?.confirmedBy ? `<span class="text-success">${utils.escapeHtml(record.paymentConfirmation.confirmedByName || 'Confirmed')}<br><small>${ui.formatDate(record.paymentConfirmation.confirmedAt)}</small></span>` : record.status === 'confirmed' ? `<button class="btn btn-sm btn-primary" onclick="pageCashier.confirmPurchasePayment('${record._id}')"><i class="fas fa-check"></i> I paid this purchase</button>` : '<span class="text-muted">Waiting for stock confirmation</span>'}</td><td>${record.receiptImageUrl ? `<a href="${utils.escapeHtml(record.receiptImageUrl)}" target="_blank" rel="noopener"><img src="${utils.escapeHtml(record.receiptImageUrl)}" alt="Supplier receipt" style="max-width:90px;max-height:70px;object-fit:contain;border-radius:4px"></a>` : 'Missing'}</td></tr>`).join('')}</tbody></table></div>`;
        } catch (err) { const box = document.getElementById('cash-purchase-receipts'); if (box) box.innerHTML = ui.errorState(err.message); }
    }
    async loadExpenses() {
        const box = document.getElementById('cash-expenses'); if (!box) return;
        try { const result = await cashierApi.getPendingExpenses(); const rows = result.expenses || [];
            if (!rows.length) { box.innerHTML = ui.emptyState('No approved expenses awaiting your confirmation', 'fa-check-circle'); return; }
            box.innerHTML = `<div class="table-container"><table><thead><tr><th>Date</th><th>Category</th><th>Description</th><th>Amount</th><th>Approved by</th><th></th></tr></thead><tbody>${rows.map(row => `<tr><td>${ui.formatDate(row.date)}</td><td>${utils.escapeHtml(row.category || '')}</td><td>${utils.escapeHtml(row.description || '')}</td><td>${ui.formatCurrency(row.amount || 0)}</td><td>${utils.escapeHtml(row.approvedBy ? `${row.approvedBy.firstName || ''} ${row.approvedBy.lastName || ''}` : '')}</td><td><button class="btn btn-sm btn-primary" onclick="pageCashier.confirmExpense('${row._id}')">I paid this expense</button></td></tr>`).join('')}</tbody></table></div>`;
        } catch (err) { box.innerHTML = ui.errorState(err.message); }
    }
    async confirmExpense(id) {
        if (!confirm('Confirm that you personally paid this expense from branch cash?')) return;
        try { await cashierApi.confirmExpensePayment(id, { notes: 'Cashier confirmed expense payment' }); ui.showToast('success', 'Expense confirmed', 'The amount was deducted from today’s cashier handover.'); await this.loadSession(); await this.loadExpenses(); }
        catch (err) { ui.showToast('error', 'Could not confirm expense', err.message); }
    }
    confirm(i) {
        const r = this.pending[i];
        ui.confirm('Confirm', `Confirm ${ui.formatCurrency(r.totalAmount)} received?`, async () => {
            try { await cashierApi.confirm(r._id, { notes: 'Confirmed' }); ui.showToast('success', 'Confirmed', 'Done'); this.loadSession(); this.loadPending(); }
            catch (err) { ui.showToast('error', 'Error', err.message); }
        });
    }
    dispute(i) {
        const r = this.pending[i];
        const content = `<div class="form-group"><label>Reason *</label><textarea id="dr" required></textarea></div>`;
        const footer = `<button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button><button class="btn btn-danger" onclick="pageCashier.doDispute('${r._id}')">Dispute</button>`;
        ui.showModal('Dispute', content, footer);
    }
    async doDispute(id) {
        try { await cashierApi.dispute(id, { reason: document.getElementById('dr').value }); ui.closeModal(); ui.showToast('success', 'Disputed', 'Done'); this.loadPending(); }
        catch (err) { ui.showToast('error', 'Error', err.message); }
    }
    async confirmPurchasePayment(id) {
        if (!confirm('Confirm that you personally paid this purchase from the branch funds?')) return;
        try { await cashierApi.confirmPurchasePayment(id, { notes: 'Cashier confirmed purchase payment' }); ui.showToast('success', 'Payment recorded', 'Your name is now linked to this purchase expense in Accounting.'); await this.loadSession(); await this.loadPurchaseReceipts(); }
        catch (err) { ui.showToast('error', 'Could not record payment', err.message); }
    }
    async closeSession() {
        if (!confirm('Close today\'s cashier session?')) return;
        try { await cashierApi.close({ notes: 'Closed from cashier page' }); ui.showToast('success', 'Session closed', 'Today\'s cashier session is closed.'); await this.loadSession(); }
        catch (err) { ui.showToast('error', 'Could not close session', err.message); }
    }
}
const pageCashier = new CashierPage();
