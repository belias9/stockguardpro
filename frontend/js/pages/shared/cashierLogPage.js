class CashierLogPage {
    async render(container) {
        this.date = new Date().toISOString().slice(0, 10);
        container.innerHTML = `<div class="card"><div class="card-header"><h3><i class="fas fa-book"></i> Cashier Log</h3><input type="date" id="cashier-log-date" value="${this.date}" onchange="pageCashierLog.load(this.value)"></div><div class="card-body"><p class="text-secondary">Read-only daily transaction and cashier journal history.</p><div id="cashier-log-table">${ui.loader()}</div></div></div>`;
        await this.load(this.date);
    }
    async load(date) {
        this.date = date || this.date;
        try { const result = await logsApi.cashier({ date: this.date }); const rows = result.rows || []; const sessions = result.sessions || []; const summary = sessions.length ? `<div class="grid-3 gap-3 mb-3">${sessions.map(session => `<div class="card"><div class="card-body"><strong>${utils.escapeHtml(session.cashierName || 'Cashier')}</strong><br>${ui.statusBadge(session.status)} · ${ui.statusBadge(session.handoverStatus)}<br>${session.totals?.transactionCount || 0} transactions · ${ui.formatCurrency(session.totals?.totalReceived || 0)}</div></div>`).join('')}</div>` : ''; const headers = [{ key: 'receiptId', label: 'Receipt' }, { key: 'cashier', label: 'Cashier' }, { key: 'amount', label: 'Amount', format: v => ui.formatCurrency(v) }, { key: 'paymentMethod', label: 'Payment' }, { key: 'confirmedAt', label: 'Time', format: v => ui.formatDate(v) }, { key: 'sessionStatus', label: 'Session', format: v => ui.statusBadge(v) }, { key: 'disputed', label: 'Disputed', format: v => v ? ui.statusBadge('disputed') : 'No' }]; document.getElementById('cashier-log-table').innerHTML = summary + (rows.length ? ui.generateTable(headers, rows) : ui.emptyState('No cashier transactions for this day', 'fa-book')); }
        catch (err) { document.getElementById('cashier-log-table').innerHTML = ui.errorState(err.message); }
    }
}
const pageCashierLog = new CashierLogPage();
