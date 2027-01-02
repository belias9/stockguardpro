class StockLogPage {
    constructor() { this.branches = []; this.warehouses = []; }

    async render(container) {
        this.date = new Date().toISOString().slice(0, 10);
        this.isEmployer = auth.user?.role === 'employer';
        this.inventoryLocked = !this.isEmployer && await inventoryModeGuard.isLocked();
        if (this.isEmployer) {
            try {
                const [branchResult, warehouseResult] = await Promise.all([
                    branchesApi.list({ limit: 200 }),
                    warehousesApi.list({ allBranches: true, limit: 500 })
                ]);
                this.branches = branchResult.branches || [];
                this.warehouses = warehouseResult.warehouses || [];
            } catch (error) {
                this.branches = [];
                this.warehouses = [];
                ui.showToast('warning', 'Location filters unavailable', error.message);
            }
        }
        const locationFilters = this.isEmployer ? `<div class="flex gap-2" style="flex-wrap:wrap">
            <select id="stock-log-branch" aria-label="Filter stock log by branch" onchange="pageStockLog.branchChanged(this.value)"><option value="">All branches</option>${this.branches.map(branch => `<option value="${branch._id}">${utils.escapeHtml(branch.name)} (${utils.escapeHtml(branch.code || '')})</option>`).join('')}</select>
            <select id="stock-log-warehouse" aria-label="Filter stock log by warehouse" onchange="pageStockLog.load()"><option value="">All warehouses</option>${this.warehouseOptions('')}</select>
        </div>` : '';
        container.innerHTML = `<div class="card"><div class="card-header"><h3><i class="fas fa-history"></i> Stock Log</h3><div class="flex gap-2" style="flex-wrap:wrap">${locationFilters}<input type="date" id="stock-log-date" value="${this.date}" onchange="pageStockLog.load(this.value)"></div></div><div class="card-body"><p class="text-secondary">Read-only warehouse stock movements. Access is limited to assigned stock personnel, managers, and employers.</p><div id="stock-log-table">${ui.loader()}</div></div></div>`;
        await this.load(this.date);
    }

    warehouseOptions(branchId) {
        return this.warehouses.filter(warehouse => !branchId || String(warehouse.branch?._id || warehouse.branch) === String(branchId))
            .map(warehouse => `<option value="${warehouse._id}">${utils.escapeHtml(warehouse.name)} (${utils.escapeHtml(warehouse.code || '')})</option>`).join('');
    }

    async branchChanged(branchId) {
        const warehouseSelect = document.getElementById('stock-log-warehouse');
        if (warehouseSelect) warehouseSelect.innerHTML = `<option value="">All warehouses</option>${this.warehouseOptions(branchId)}`;
        await this.load();
    }

    async load(date) {
        this.date = date || document.getElementById('stock-log-date')?.value || this.date;
        const params = { date: this.date };
        if (this.isEmployer) {
            const branchId = document.getElementById('stock-log-branch')?.value || '';
            const warehouseId = document.getElementById('stock-log-warehouse')?.value || '';
            if (branchId) params.branchId = branchId;
            else params.allBranches = true;
            if (warehouseId) params.warehouseId = warehouseId;
        }
        try {
            const result = await logsApi.stock(params);
            const rows = (result.rows || []).map(row => ({
                item: `${utils.escapeHtml(row.itemName || '')} (${utils.escapeHtml(row.itemCode || '')})`,
                warehouse: utils.escapeHtml(row.warehouseName || '-'),
                type: row.movement?.type,
                quantity: row.movement?.quantity,
                balance: row.movement?.newQuantity,
                reason: utils.escapeHtml(row.movement?.reason || row.movement?.reference || '-'),
                collectedBy: row.collectorName ? `${utils.escapeHtml(row.collectorName)}${row.collectorEmployeeId ? ` (${utils.escapeHtml(row.collectorEmployeeId)})` : ''}` : '-',
                performedBy: utils.escapeHtml(row.movement?.performedByName || '-'),
                timestamp: row.movement?.timestamp
            }));
            const headers = [
                { key: 'item', label: 'Item' }, { key: 'warehouse', label: 'Warehouse' },
                { key: 'type', label: 'Movement' }, { key: 'quantity', label: 'Quantity' },
                { key: 'balance', label: 'New balance', format: value => this.inventoryLocked ? `<span style="filter:blur(5px);user-select:none" aria-label="Hidden during inventory mode">${utils.escapeHtml(String(value ?? ''))}</span>` : value }, { key: 'reason', label: 'Reason / reference' },
                { key: 'collectedBy', label: 'Collected by' }, { key: 'performedBy', label: 'Recorded by' },
                { key: 'timestamp', label: 'Time', format: value => ui.formatDate(value) }
            ];
            document.getElementById('stock-log-table').innerHTML = rows.length ? ui.generateTable(headers, rows) : ui.emptyState('No stock movements for this day and location', 'fa-history');
        } catch (error) { document.getElementById('stock-log-table').innerHTML = ui.errorState(error.message); }
    }
}

const pageStockLog = new StockLogPage();
