class StockLogPage {
    async render(container) {
        this.date = new Date().toISOString().slice(0, 10);
        container.innerHTML = `<div class="card"><div class="card-header"><h3><i class="fas fa-history"></i> Stock Log</h3><input type="date" id="stock-log-date" value="${this.date}" onchange="pageStockLog.load(this.value)"></div><div class="card-body"><p class="text-secondary">Read-only warehouse stock movements. Access is limited to assigned stock personnel, managers, and employers.</p><div id="stock-log-table">${ui.loader()}</div></div></div>`;
        await this.load(this.date);
    }
    async load(date) {
        this.date = date || this.date;
        try { const result = await logsApi.stock({ date: this.date }); const rows = (result.rows || []).map(row => ({ item: `${row.itemName} (${row.itemCode})`, warehouse: row.warehouseName || '-', type: row.movement?.type, quantity: row.movement?.quantity, balance: row.movement?.newQuantity, reason: row.movement?.reason || row.movement?.reference || '-', performedBy: row.movement?.performedByName || '-', timestamp: row.movement?.timestamp })); const headers = [{ key: 'item', label: 'Item' }, { key: 'warehouse', label: 'Warehouse' }, { key: 'type', label: 'Movement' }, { key: 'quantity', label: 'Quantity' }, { key: 'balance', label: 'New balance' }, { key: 'reason', label: 'Reason / reference' }, { key: 'performedBy', label: 'Performed by' }, { key: 'timestamp', label: 'Time', format: v => ui.formatDate(v) }]; document.getElementById('stock-log-table').innerHTML = rows.length ? ui.generateTable(headers, rows) : ui.emptyState('No stock movements for this day', 'fa-history'); }
        catch (err) { document.getElementById('stock-log-table').innerHTML = ui.errorState(err.message); }
    }
}
const pageStockLog = new StockLogPage();
