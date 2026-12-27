class CashierLogPage {
    constructor() { this.branches = []; this.stores = []; }

    async render(container) {
        this.date = new Date().toISOString().slice(0, 10);
        this.isEmployer = auth.user?.role === 'employer';
        if (this.isEmployer) {
            try {
                const [branchResult, storeResult] = await Promise.all([
                    branchesApi.list({ limit: 200 }),
                    storesApi.list({ allBranches: true, limit: 100 })
                ]);
                this.branches = branchResult.branches || [];
                this.stores = storeResult.stores || [];
            } catch (error) {
                this.branches = [];
                this.stores = [];
                ui.showToast('warning', 'Location filters unavailable', error.message);
            }
        }
        const locationFilters = this.isEmployer ? `<div class="flex gap-2" style="flex-wrap:wrap">
            <select id="cashier-log-branch" aria-label="Filter cashier log by branch" onchange="pageCashierLog.branchChanged(this.value)"><option value="">All branches</option>${this.branches.map(branch => `<option value="${branch._id}">${utils.escapeHtml(branch.name)} (${utils.escapeHtml(branch.code || '')})</option>`).join('')}</select>
            <select id="cashier-log-store" aria-label="Filter cashier log by store" onchange="pageCashierLog.load()"><option value="">All stores</option>${this.storeOptions('')}</select>
        </div>` : '';
        container.innerHTML = `<div class="card"><div class="card-header"><h3><i class="fas fa-book"></i> Cashier Log</h3><div class="flex gap-2" style="flex-wrap:wrap">${locationFilters}<input type="date" id="cashier-log-date" value="${this.date}" onchange="pageCashierLog.load(this.value)"></div></div><div class="card-body"><p class="text-secondary">Read-only daily transaction and cashier journal history.</p><div id="cashier-log-table">${ui.loader()}</div></div></div>`;
        await this.load(this.date);
    }

    storeOptions(branchId) {
        return this.stores.filter(store => !branchId || String(store.branch?._id || store.branch) === String(branchId))
            .map(store => `<option value="${store._id}">${utils.escapeHtml(store.name)} (${utils.escapeHtml(store.code || '')})</option>`).join('');
    }

    async branchChanged(branchId) {
        const storeSelect = document.getElementById('cashier-log-store');
        if (storeSelect) storeSelect.innerHTML = `<option value="">All stores</option>${this.storeOptions(branchId)}`;
        await this.load();
    }

    async load(date) {
        this.date = date || document.getElementById('cashier-log-date')?.value || this.date;
        const params = { date: this.date };
        if (this.isEmployer) {
            const branchId = document.getElementById('cashier-log-branch')?.value || '';
            const storeId = document.getElementById('cashier-log-store')?.value || '';
            if (branchId) params.branchId = branchId;
            else params.allBranches = true;
            if (storeId) params.storeId = storeId;
        }
        try {
            const result = await logsApi.cashier(params);
            const rows = result.rows || [];
            const sessions = this.isEmployer && !params.storeId ? result.sessions || [] : [];
            const summary = sessions.length ? `<div class="grid-3 gap-3 mb-3">${sessions.map(session => `<div class="card"><div class="card-body"><strong>${utils.escapeHtml(session.cashierName || 'Cashier')}</strong><br>${ui.statusBadge(session.status)} · ${ui.statusBadge(session.handoverStatus)}<br>${session.totals?.transactionCount || 0} transactions · ${ui.formatCurrency(session.totals?.totalReceived || 0)}</div></div>`).join('')}</div>` : '';
            const headers = [
                { key: 'receiptId', label: 'Receipt' }, { key: 'cashier', label: 'Cashier' },
                { key: 'amount', label: 'Amount', format: value => ui.formatCurrency(value) },
                { key: 'paymentMethod', label: 'Payment' }, { key: 'confirmedAt', label: 'Time', format: value => ui.formatDate(value) },
                { key: 'sessionStatus', label: 'Session', format: value => ui.statusBadge(value) },
                { key: 'disputed', label: 'Disputed', format: value => value ? ui.statusBadge('disputed') : 'No' }
            ];
            document.getElementById('cashier-log-table').innerHTML = summary + (rows.length ? ui.generateTable(headers, rows) : ui.emptyState('No cashier transactions for this day and location', 'fa-book'));
        } catch (error) { document.getElementById('cashier-log-table').innerHTML = ui.errorState(error.message); }
    }
}

const pageCashierLog = new CashierLogPage();
