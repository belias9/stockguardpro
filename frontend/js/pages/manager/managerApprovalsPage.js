class ManagerApprovalsPage {
    constructor() { this.withdrawals = []; this.priceApprovals = []; this.purchaseRecords = []; this.cashierSessions = []; }
    async render(container) {
        if (typeof refreshNotificationBadges === 'function') refreshNotificationBadges();
        api.post('/notifications/read-all').catch(() => {});
        container.innerHTML = `${auth.user?.role === 'employer' || auth.user?.activeRoles?.includes('manager') ? `<div class="card mb-4"><div class="card-header"><h3><i class="fas fa-user-shield"></i> Administration & Stock Requests</h3></div><div class="card-body"><div id="mgr-admin-approvals">${ui.loader()}</div></div></div>` : ''}
            <div class="card mb-4">
            <div class="card mb-4">
                <div class="card-header"><h3><i class="fas fa-check-circle"></i> Withdrawals to Approve</h3><span class="text-sm">From <input id="mgr-wd-from" type="date" onchange="pageManagerApprovals.loadWithdrawals()"> To <input id="mgr-wd-to" type="date" onchange="pageManagerApprovals.loadWithdrawals()"></span></div>
                <div class="card-body"><div id="mgr-wd">${ui.loader()}</div></div>
            </div>
            <div class="card mb-4">
                <div class="card-header"><h3><i class="fas fa-receipt"></i> Sales Awaiting Approval</h3></div>
                <div class="card-body"><div id="mgr-sales-approvals">${ui.loader()}</div></div>
            </div>
            <div class="card mb-4">
                <div class="card-header"><h3><i class="fas fa-file-invoice"></i> Purchase Receipts</h3></div>
                <div class="card-body"><div id="mgr-purchase-receipts">${ui.loader()}</div></div>
            </div>
            <div class="card mb-4">
                <div class="card-header"><h3><i class="fas fa-cash-register"></i> Cashier Handover Confirmation</h3></div>
                <div class="card-body"><p class="text-secondary">Confirm the money physically received after a cashier closes today’s session.</p><div id="mgr-cashier-handovers">${ui.loader()}</div></div>
            </div>
            <div class="card">
                <div class="card-header"><h3><i class="fas fa-users"></i> Team Attendance Today</h3></div>
                <div class="card-body"><div id="mgr-att">${ui.loader()}</div></div>
            </div>`;
        await Promise.all([this.loadWithdrawals(), this.loadPriceApprovals(), this.loadPurchaseReceipts(), this.loadCashierHandovers(), this.loadAttendance(), auth.user?.role === 'employer' || auth.user?.activeRoles?.includes('manager') ? this.loadAdminApprovals() : Promise.resolve()]);
    }
    async loadAdminApprovals() {
        try {
            const status = document.getElementById('mgr-admin-status')?.value || 'pending';
            const params = new URLSearchParams({ status });
            const from = document.getElementById('mgr-admin-from')?.value;
            const to = document.getElementById('mgr-admin-to')?.value;
            if (from) params.set('startDate', new Date(`${from}T00:00:00`).toISOString());
            if (to) params.set('endDate', new Date(`${to}T23:59:59.999`).toISOString());
            const result = await api.get(`/management-approvals?${params}`); const box = document.getElementById('mgr-admin-approvals');
            if (!box) return;
            const controls = `<div class="flex gap-2 items-center mb-3"><label>Status <select id="mgr-admin-status" onchange="pageManagerApprovals.loadAdminApprovals()"><option value="pending" ${status==='pending'?'selected':''}>Pending</option><option value="approved" ${status==='approved'?'selected':''}>Approved</option><option value="rejected" ${status==='rejected'?'selected':''}>Rejected</option><option value="all" ${status==='all'?'selected':''}>All</option></select></label><label>From <input id="mgr-admin-from" type="date" value="${from||''}" onchange="pageManagerApprovals.loadAdminApprovals()"></label><label>To <input id="mgr-admin-to" type="date" value="${to||''}" onchange="pageManagerApprovals.loadAdminApprovals()"></label></div>`;
            if (!result.approvals?.length) { box.innerHTML = controls + ui.emptyState(status === 'pending' ? 'No pending manager requests' : 'No approval records in this period', 'fa-user-shield'); return; }
            box.innerHTML = `${controls}<div class="table-container"><table><thead><tr><th>Type</th><th>Employee</th><th>Requested by</th><th>Requested</th><th>Status</th><th>Decision by / date</th><th>Reason</th><th>Action</th></tr></thead><tbody>${result.approvals.map(a => `<tr><td>${utils.escapeHtml(a.type.replaceAll('_', ' '))}</td><td>${utils.escapeHtml(`${a.targetUser?.firstName || ''} ${a.targetUser?.lastName || ''}`)}</td><td>${utils.escapeHtml(`${a.requestedBy?.firstName || ''} ${a.requestedBy?.lastName || ''}`)}</td><td>${a.createdAt ? new Date(a.createdAt).toLocaleString() : '—'}</td><td>${ui.statusBadge(a.status)}</td><td>${utils.escapeHtml(`${a.decisionBy?.firstName || ''} ${a.decisionBy?.lastName || ''}`)}${a.decisionAt ? `<br>${new Date(a.decisionAt).toLocaleString()}` : ''}</td><td>${utils.escapeHtml(a.reason || '—')}</td><td>${a.status === 'pending' ? `<button class="btn btn-sm btn-success" onclick="pageManagerApprovals.decideAdmin('${a._id}','approve')">Approve</button> <button class="btn btn-sm btn-danger" onclick="pageManagerApprovals.decideAdmin('${a._id}','reject')">Reject</button>` : 'Reviewed'}</td></tr>`).join('')}</tbody></table></div>`;
        } catch (err) { const box = document.getElementById('mgr-admin-approvals'); if (box) box.innerHTML = ui.errorState(err.message); }
    }
    async decideAdmin(id, decision) { const reason = decision === 'reject' ? (prompt('Reason for rejecting this request:') || '') : ''; if (decision === 'reject' && !reason.trim()) return; try { await api.put(`/management-approvals/${id}/decision`, { decision, reason }); ui.showToast('success', decision === 'approve' ? 'Approved' : 'Rejected', 'Manager request updated and saved to approval history.'); await this.loadAdminApprovals(); } catch (err) { ui.showToast('error', 'Could not update request', err.message); } }
    async loadCashierHandovers() {
        try {
            const result = await cashierApi.listSessions({ date: new Date().toISOString().slice(0, 10), limit: 100 });
            this.cashierSessions = (result.sessions || []).filter(s => s.status === 'closed');
            const box = document.getElementById('mgr-cashier-handovers');
            if (!this.cashierSessions.length) { box.innerHTML = ui.emptyState('No closed cashier sessions awaiting handover', 'fa-cash-register'); return; }
            box.innerHTML = `<div class="table-container"><table><thead><tr><th>Cashier</th><th>Closed</th><th>Expected</th><th>Received</th><th>Status</th><th>Action</th></tr></thead><tbody>${this.cashierSessions.map((s, i) => { const expected = s.handover?.expectedAmount ?? s.totals?.totalReceived ?? 0; const received = s.handover?.receivedAmount; const pending = s.handoverStatus === 'pending' || !s.handoverStatus; return `<tr><td>${utils.escapeHtml(s.cashierName || '')}</td><td>${s.closedAt ? new Date(s.closedAt).toLocaleString() : '—'}</td><td>${ui.formatCurrency(expected)}</td><td>${received === null || received === undefined ? '—' : ui.formatCurrency(received)}</td><td>${ui.statusBadge(s.handoverStatus || 'pending')}</td><td><button class="btn btn-sm btn-secondary" onclick="pageManagerApprovals.viewCashierJournal(${i})">View journal</button> ${pending ? `<button class="btn btn-sm btn-success" onclick="pageManagerApprovals.confirmHandover(${i})">Confirm money received</button>` : 'Confirmed'} ${auth.user?.role === 'employer' ? `<button class="btn btn-sm btn-warning" onclick="pageManagerApprovals.reopenSession(${i})">Reopen session</button>` : ''}</td></tr>`; }).join('')}</tbody></table></div>`;
        } catch (err) { const box = document.getElementById('mgr-cashier-handovers'); if (box) box.innerHTML = ui.errorState(err.message); }
    }
    async viewCashierJournal(index) {
        const session = this.cashierSessions[index]; if (!session) return;
        const date = new Date(session.date).toISOString().slice(0, 10);
        try {
            const result = await accountingApi.list({ startDate: date, endDate: date, branchId: session.branch?._id || session.branch || '' });
            const entries = result.entries || [];
            const transactions = (session.transactions || []).map(t => `<tr><td>Sale</td><td>${utils.escapeHtml(t.receiptId || '')}</td><td>${utils.formatCurrency ? utils.formatCurrency(t.amount) : ui.formatCurrency(t.amount)}</td><td>${utils.escapeHtml(t.paymentMethod || '')}</td><td>${t.confirmedAt ? new Date(t.confirmedAt).toLocaleString() : '—'}</td></tr>`).join('') || '<tr><td colspan="5">No confirmed cashier transactions.</td></tr>';
            const accounting = entries.map(e => `<tr><td>${utils.escapeHtml(e.type || 'Accounting')}</td><td>${utils.escapeHtml(e.description || e.category || '')}</td><td>${ui.formatCurrency(e.amount)}</td><td>${utils.escapeHtml(e.status || '')}</td><td>${e.date ? ui.formatDate(e.date) : ''}</td></tr>`).join('') || '<tr><td colspan="5">No accounting entries for this date.</td></tr>';
            ui.showModal(`Cashier journal — ${utils.escapeHtml(session.cashierName || '')}`, `<h4>Confirmed sales and income</h4><div class="table-container"><table><thead><tr><th>Type</th><th>Reference</th><th>Amount</th><th>Method</th><th>Time</th></tr></thead><tbody>${transactions}</tbody></table></div><h4 class="mt-3">Expenses, loans and other accounting entries</h4><div class="table-container"><table><thead><tr><th>Type</th><th>Description</th><th>Amount</th><th>Status</th><th>Date</th></tr></thead><tbody>${accounting}</tbody></table></div>`, '<button class="btn btn-primary" onclick="ui.closeModal()">Close</button>');
        } catch (err) { ui.showToast('error', 'Could not load cashier journal', err.message); }
    }
    confirmHandover(index) {
        const session = this.cashierSessions[index]; if (!session) return;
        const expected = session.handover?.expectedAmount ?? session.totals?.totalReceived ?? 0;
        const content = `<div class="form-group"><label>Expected amount</label><input value="${expected.toFixed(2)}" disabled></div><div class="form-group"><label>Amount actually received *</label><input id="handover-amount" type="number" min="0" step="0.01" value="${expected.toFixed(2)}" required></div><div class="form-group"><label>Notes</label><textarea id="handover-notes" placeholder="Optional shortage, overage or handover note"></textarea></div>`;
        const footer = `<button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button><button class="btn btn-primary" onclick="pageManagerApprovals.doConfirmHandover('${session.id || session._id}')">Confirm receipt</button>`;
        ui.showModal(`Receive money from ${utils.escapeHtml(session.cashierName || 'cashier')}`, content, footer);
    }
    async doConfirmHandover(id) {
        const amount = Number(document.getElementById('handover-amount')?.value);
        if (!Number.isFinite(amount) || amount < 0) { ui.showToast('error', 'Invalid amount', 'Enter the amount actually received.'); return; }
        try { await cashierApi.confirmHandover(id, { receivedAmount: amount, notes: document.getElementById('handover-notes')?.value || '' }); ui.closeModal(); ui.showToast('success', 'Money received confirmed', 'The cashier handover has been recorded.'); await this.loadCashierHandovers(); }
        catch (err) { ui.showToast('error', 'Could not confirm handover', err.message); }
    }
    async reopenSession(index) { const session = this.cashierSessions[index]; if (!session || auth.user?.role !== 'employer') return; if (!confirm(`Reopen ${session.cashierName || 'this cashier'}'s closed session?`)) return; try { await cashierApi.reopen(session.id || session._id); ui.showToast('success', 'Session reopened', 'The cashier can continue recording receipts.'); await this.loadCashierHandovers(); } catch (err) { ui.showToast('error', 'Could not reopen session', err.message); } }
    async loadPurchaseReceipts() {
        try {
            const result = await preRecordApi.list({ limit: 100 });
            const records = result.preRecords || [];
            this.purchaseRecords = records;
            const box = document.getElementById('mgr-purchase-receipts');
            if (!records.length) { box.innerHTML = ui.emptyState('No purchase receipts', 'fa-file-invoice'); return; }
            const canConfirm = auth.user?.role === 'employer' || auth.user?.isMainStock === true;
            box.innerHTML = `<div class="table-container"><table><thead><tr><th>Purchase</th><th>Buyer</th><th>Warehouse</th><th>Status</th><th>Receipt</th>${canConfirm ? '<th>Actions</th>' : ''}</tr></thead><tbody>${records.map((record, index) => `<tr><td>${utils.escapeHtml(record.preRecordId || '')}</td><td>${utils.escapeHtml(record.buyerName || '')}</td><td>${utils.escapeHtml(record.warehouse?.name || '')}</td><td>${ui.statusBadge(record.status)}</td><td>${record.receiptImageUrl ? `<a href="${utils.escapeHtml(record.receiptImageUrl)}" target="_blank" rel="noopener">View receipt</a>` : 'Missing'}</td>${canConfirm ? `<td>${record.status === 'pending' ? `<button class="btn btn-sm btn-success" onclick="pageManagerApprovals.confirmPurchase(${index})">Confirm stock</button> <button class="btn btn-sm btn-danger" onclick="pageManagerApprovals.rejectPurchase(${index})">Reject</button>` : '—'}</td>` : ''}</tr>`).join('')}</tbody></table></div>`;
        } catch (err) { const box = document.getElementById('mgr-purchase-receipts'); if (box) box.innerHTML = ui.errorState(err.message); }
    }
    confirmPurchase(index) {
        const record = this.purchaseRecords[index]; if (!record || record.status !== 'pending') return;
        ui.confirm('Confirm purchase', `Add ${record.preRecordId} to stock?`, async () => {
            try { await preRecordApi.confirm(record._id, { notes: 'Confirmed from approvals page', itemImages: [] }); ui.showToast('success', 'Purchase confirmed', 'Stock was updated'); await this.loadPurchaseReceipts(); }
            catch (err) { ui.showToast('error', 'Could not confirm purchase', err.message); }
        });
    }
    rejectPurchase(index) {
        const record = this.purchaseRecords[index]; if (!record || record.status !== 'pending') return;
        const reason = prompt(`Reason for rejecting ${record.preRecordId}:`); if (!reason?.trim()) return;
        preRecordApi.reject(record._id, { reason: reason.trim() }).then(async () => { ui.showToast('success', 'Purchase rejected', 'The purchase record was rejected'); await this.loadPurchaseReceipts(); }).catch(err => ui.showToast('error', 'Could not reject purchase', err.message));
    }
    async loadPriceApprovals() {
        try {
            const res = await receiptsApi.priceApprovals({ status: 'pending' });
            this.priceApprovals = res.approvals || [];
            const c = document.getElementById('mgr-sales-approvals');
            if (!this.priceApprovals.length) { c.innerHTML = ui.emptyState('No sales awaiting approval', 'fa-receipt'); return; }
            const headers = [
                { key: 'approvalId', label: 'Request' },
                { key: 'type', label: 'Reason', format: value => value === 'cross_branch_sale' ? 'Cross-branch sale' : value === 'below_price' ? 'Below listed price' : value },
                { key: 'itemName', label: 'Item' },
                { key: 'quantity', label: 'Quantity' },
                { key: 'proposedPrice', label: 'Sale price', format: value => ui.formatCurrency(value) },
                { key: 'requestedByName', label: 'Requested by' }
            ];
            const actions = [
                { icon: 'fa-check', title: 'Approve', class: 'text-success', handler: 'pageManagerApprovals.approvePrice' },
                { icon: 'fa-times', title: 'Reject', class: 'text-danger', handler: 'pageManagerApprovals.rejectPrice' }
            ];
            c.innerHTML = ui.generateTable(headers, this.priceApprovals, { actions });
        } catch (err) { document.getElementById('mgr-sales-approvals').innerHTML = ui.errorState(err.message); }
    }
    approvePrice(index) {
        const item = this.priceApprovals[index]; if (!item) return;
        ui.confirm('Approve sale', `Approve ${item.type === 'cross_branch_sale' ? 'cross-branch sale' : 'below-price sale'} for ${item.itemName}?`, async () => {
            try { await receiptsApi.approvePrice(item.id); ui.showToast('success', 'Approved', 'Sale approval recorded'); this.loadPriceApprovals(); }
            catch (err) { ui.showToast('error', 'Could not approve', err.message); }
        });
    }
    rejectPrice(index) {
        const item = this.priceApprovals[index]; if (!item) return;
        const reason = prompt(`Reason for rejecting ${item.itemName}:`);
        if (!reason?.trim()) return;
        receiptsApi.rejectPrice(item.id, { reason: reason.trim() }).then(() => { ui.showToast('success', 'Rejected', 'Sale request rejected'); this.loadPriceApprovals(); })
            .catch(err => ui.showToast('error', 'Could not reject', err.message));
    }
    async loadWithdrawals() {
        try {
            const params = { status: 'pending', limit: 100 };
            if (document.getElementById('mgr-wd-from')?.value) params.startDate = document.getElementById('mgr-wd-from').value;
            if (document.getElementById('mgr-wd-to')?.value) params.endDate = document.getElementById('mgr-wd-to').value + 'T23:59:59.999Z';
            const res = await withdrawalsApi.list(params);
            this.withdrawals = res.withdrawals || [];
            const c = document.getElementById('mgr-wd');
            if (!this.withdrawals.length) { c.innerHTML = ui.emptyState('No pending withdrawals', 'fa-check-circle'); return; }
            const headers = [
                { key: 'withdrawalId', label: 'ID' },
                { key: 'requesterName', label: 'From' },
                { key: 'totalItems', label: 'Items' },
                { key: 'status', label: 'Status', format: v => ui.statusBadge(v) }
            ];
            const actions = [
                { icon: 'fa-check', title: 'Approve', class: 'text-success', handler: 'pageManagerApprovals.approve' },
                { icon: 'fa-times', title: 'Reject', class: 'text-danger', handler: 'pageManagerApprovals.reject' }
            ];
            c.innerHTML = ui.generateTable(headers, this.withdrawals, { actions });
        } catch (err) { document.getElementById('mgr-wd').innerHTML = ui.errorState(err.message); }
    }
    approve(i) {
        const w = this.withdrawals[i];
        ui.confirm('Approve', `Approve ${w.withdrawalId}?`, async () => {
            try { await withdrawalsApi.approve(w._id, { comments: 'Approved' }); ui.showToast('success', 'Approved', 'Done'); this.loadWithdrawals(); }
            catch (err) { ui.showToast('error', 'Error', err.message); }
        });
    }
    reject(i) {
        const w = this.withdrawals[i];
        const content = `<div class="form-group"><label>Reason *</label><textarea id="rj" required></textarea></div>`;
        const footer = `<button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button><button class="btn btn-danger" onclick="pageManagerApprovals.doReject('${w._id}')">Reject</button>`;
        ui.showModal('Reject', content, footer);
    }
    async doReject(id) {
        try { await withdrawalsApi.reject(id, { reason: document.getElementById('rj').value }); ui.closeModal(); ui.showToast('success', 'Rejected', 'Done'); this.loadWithdrawals(); }
        catch (err) { ui.showToast('error', 'Error', err.message); }
    }
    async loadAttendance() {
        try {
            const res = await attendanceApi.today();
            document.getElementById('mgr-att').innerHTML = `
                <div class="stats-grid">
                    <div class="stat-card"><div class="stat-icon success"><i class="fas fa-user-check"></i></div><div class="stat-content"><div class="stat-value">${res.present?.length || 0}</div><div class="stat-label">Present</div></div></div>
                    <div class="stat-card"><div class="stat-icon warning"><i class="fas fa-user-clock"></i></div><div class="stat-content"><div class="stat-value">${res.late?.length || 0}</div><div class="stat-label">Late</div></div></div>
                    <div class="stat-card"><div class="stat-icon danger"><i class="fas fa-user-times"></i></div><div class="stat-content"><div class="stat-value">${res.absent?.length || 0}</div><div class="stat-label">Absent</div></div></div>
                </div>`;
        } catch (err) { document.getElementById('mgr-att').innerHTML = ui.errorState(err.message); }
    }
}
const pageManagerApprovals = new ManagerApprovalsPage();
