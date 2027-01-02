class ReportsPage {
    async render(container) {
        if (!await auth.ensureSensitiveAccess('financial reports')) { container.innerHTML = ui.errorState('Password verification is required to view financial reports.'); return; }
        container.innerHTML = `
            <div class="grid-2 mb-4">
                <div class="card">
                    <div class="card-header"><h3><i class="fas fa-coins"></i> Company Value</h3></div>
                    <div class="card-body"><div id="company-value">${ui.loader()}</div></div>
                </div>
                <div class="card">
                    <div class="card-header"><h3><i class="fas fa-warehouse"></i> Structure Value</h3></div>
                    <div class="card-body"><div id="structure-value">${ui.loader()}</div></div>
                </div>
            </div>
            <div class="card">
                <div class="card-header">
                    <h3><i class="fas fa-chart-pie"></i> Sales & Profit</h3>
                    <div class="flex gap-2">
                        <input type="date" id="r-start">
                        <input type="date" id="r-end">
                        <button class="btn btn-primary btn-sm" onclick="pageReports.loadStructure()">Apply</button>
                    </div>
                </div>
                <div class="card-body"><div id="sales-summary">${ui.loader()}</div></div>
            </div>
        `;
        await Promise.all([this.loadCompany(), this.loadStructure()]);
    }

    async loadCompany() {
        try {
            const res = await dashboardApi.companyValue();
            const d = res.inventory || {};
            document.getElementById('company-value').innerHTML = `
                <div class="stat-card mb-2">
                    <div class="stat-icon primary"><i class="fas fa-boxes"></i></div>
                    <div class="stat-content">
                        <div class="stat-value">${ui.formatCurrency(d.costValue || 0)}</div>
                        <div class="stat-label">Inventory Cost Value</div>
                    </div>
                </div>
                <div class="stat-card mb-2">
                    <div class="stat-icon success"><i class="fas fa-tag"></i></div>
                    <div class="stat-content">
                        <div class="stat-value">${ui.formatCurrency(d.sellingValue || 0)}</div>
                        <div class="stat-label">Selling Value</div>
                    </div>
                </div>
                <div class="stat-card">
                    <div class="stat-icon info"><i class="fas fa-chart-line"></i></div>
                    <div class="stat-content">
                        <div class="stat-value">${ui.formatCurrency(d.potentialProfit || 0)}</div>
                        <div class="stat-label">Potential Profit</div>
                    </div>
                </div>
            `;
        } catch (err) { document.getElementById('company-value').innerHTML = ui.errorState(err.message); }
    }

    async loadStructure() {
        try {
            const params = {};
            const s = document.getElementById('r-start')?.value;
            const e = document.getElementById('r-end')?.value;
            if (s) params.startDate = s;
            if (e) params.endDate = e;
            const res = await dashboardApi.structureValue(params);

            const structures = res.structures || [];
            const structuresHtml = structures.map(s => `
                <div class="p-2 mb-2 rounded" style="background:var(--bg-primary);">
                <p class="text-sm font-semibold">${utils.escapeHtml(s.locationType === 'store' ? 'Store' : 'Warehouse')}: ${utils.escapeHtml(s.locationName || s.locationId || 'Unassigned')}</p>
                    <p class="text-xs">Items: ${s.itemCount} | Cost: ${ui.formatCurrency(s.stockValue)} | Profit: ${ui.formatCurrency(s.potentialProfit)}</p>
                </div>
            `).join('') || '<p class="text-muted text-sm">No data</p>';
            document.getElementById('structure-value').innerHTML = structuresHtml;

            const sales = res.sales || {};
            document.getElementById('sales-summary').innerHTML = `
                <div class="stats-grid">
                    <div class="stat-card">
                        <div class="stat-icon primary"><i class="fas fa-receipt"></i></div>
                        <div class="stat-content"><div class="stat-value">${sales.transactionCount || 0}</div><div class="stat-label">Transactions</div></div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-icon success"><i class="fas fa-money-bill"></i></div>
                        <div class="stat-content"><div class="stat-value">${ui.formatCurrency(sales.totalSold || 0)}</div><div class="stat-label">Collected, including tax</div></div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-icon info"><i class="fas fa-chart-line"></i></div>
                        <div class="stat-content"><div class="stat-value">${ui.formatCurrency(sales.profit || 0)}</div><div class="stat-label">Profit</div></div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-icon warning"><i class="fas fa-percentage"></i></div>
                        <div class="stat-content"><div class="stat-value">${(sales.profitMargin || 0).toFixed(1)}%</div><div class="stat-label">Margin</div></div>
                    </div>
                </div>
                <div class="card mt-3"><div class="card-header"><h4><i class="fas fa-chart-pie"></i> Performance charts</h4></div><div class="card-body"><p>Revenue excluding recorded tax: ${ui.formatCurrency(sales.revenueExcludingTax || 0)}</p><div class="grid-2 gap-3">${this.bar('Revenue, excluding tax', sales.revenueExcludingTax, Math.max(1, sales.revenueExcludingTax), true)}${this.bar('Gross profit', sales.profit, Math.max(1, sales.revenueExcludingTax), true)}${this.bar('Margin', sales.profitMargin, 100, false)}${this.bar('Transactions', sales.transactionCount, Math.max(1, sales.transactionCount), false)}</div>${this.pie('Revenue composition',[['Gross profit',sales.profit],['Cost of sales',sales.totalCost]])}</div></div>
            `;
        } catch (err) {
            document.getElementById('structure-value').innerHTML = ui.errorState(err.message);
            document.getElementById('sales-summary').innerHTML = ui.errorState(err.message);
        }
    }
    bar(label, value, max, money) { const pct=Math.min(100,Math.max(0,Number(value||0)/Math.max(1,Number(max||1))*100)); return `<div><div class="flex justify-between"><span>${label}</span><strong>${money?ui.formatCurrency(value||0):`${Number(value||0).toFixed(1)}${label==='Margin'?'%':''}`}</strong></div><div style="height:10px;background:#e8edf5;border-radius:8px;overflow:hidden;margin-top:6px"><div style="height:100%;width:${pct}%;background:#159447"></div></div></div>`; }
    pie(title, values) { const colors=['#159447','#165dca']; const total=values.reduce((s,x)=>s+Number(x[1]||0),0); let cursor=0; const stops=values.map((x,i)=>{const start=cursor/Math.max(1,total)*360;cursor+=Number(x[1]||0);return `${colors[i%colors.length]} ${start}deg ${cursor/Math.max(1,total)*360}deg`;}).join(','); return `<div class="mt-3"><strong>${title}</strong><div style="display:flex;align-items:center;gap:16px;margin-top:8px"><div style="width:120px;height:120px;border-radius:50%;background:conic-gradient(${stops||'#e8edf5 0 360deg'});box-shadow:inset 0 0 0 30px #fff"></div><div>${values.map((x,i)=>`<div style="color:${colors[i%colors.length]}">● <span style="color:inherit">${x[0]}: ${ui.formatCurrency(x[1]||0)}</span></div>`).join('')}</div></div></div>`; }
}

const pageReports = new ReportsPage();
