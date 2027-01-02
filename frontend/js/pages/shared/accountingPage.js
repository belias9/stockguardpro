const accountingApi = {
    list: params => api.get(`/accounting?${qs(params)}`),
    create: data => api.post('/accounting', data),
    decide: (id, status) => api.put(`/accounting/${id}/decision`, { status }),
    accounts: () => api.get('/accounting/ledger/accounts'),
    updateCashFlowCategory: (id, category) => api.put(`/accounting/ledger/accounts/${id}/cash-flow-category`, { category }),
    report: (type, params) => api.get(`/accounting/ledger/reports/${type}?${qs(params)}`),
    journals: params => api.get(`/accounting/ledger/journals?${qs(params)}`),
    createJournal: data => api.post('/accounting/ledger/journals', data),
    decideJournal: (id, status) => api.put(`/accounting/ledger/journals/${id}/decision`, { status }),
    periods: () => api.get('/accounting/ledger/periods'),
    createPeriod: data => api.post('/accounting/ledger/periods', data),
    closePeriod: (id, reason) => api.put(`/accounting/ledger/periods/${id}/close`, { reason }),
    analysis: params => api.get(`/accounting/ledger/analysis?${qs(params)}`),
    closeLedgerSession: data => api.post('/accounting/ledger/sessions/close', data),
    reverseJournal: (id, reason) => api.post(`/accounting/ledger/journals/${id}/reverse`, { reason }),
    backfill: data => api.post('/accounting/ledger/backfill', data || {}),
    configuration: () => api.get('/accounting/configuration'),
    updateConfiguration: data => api.put('/accounting/configuration', data),
    bankAccounts: () => api.get('/accounting/bank-accounts'),
    createBankAccount: data => api.post('/accounting/bank-accounts', data),
    reconciliations: () => api.get('/accounting/bank-reconciliations'),
    importBankStatement: data => api.post('/accounting/bank-reconciliations/statement-import', data),
    commitBankReconciliation: data => api.post('/accounting/bank-reconciliations/commit', data),
    reconcileBank: data => api.post('/accounting/bank-reconciliations', data)
};

class AccountingPage {
    constructor() { this.entries = []; this.branches = []; this.summary = {}; }
    isCashier() { return auth.user.role !== 'employer' && auth.user.activeRoles?.includes('cashier') && !auth.user.activeRoles?.includes('accounting'); }
    canViewLoans() { return auth.user.role === 'employer' || (auth.user.delegatedPermissions || []).some(p => p.enabled && p.key === 'accounting.loans_view'); }
    canCreate() {
        return auth.user.role === 'employer' || auth.user.activeRoles?.some(r => ['accounting', 'cashier'].includes(r)) || (auth.user.delegatedPermissions || []).some(p => p.enabled && p.key === 'accounting.create');
    }
    canApprove() {
        return auth.user.role === 'employer' || auth.user.activeRoles?.includes('accounting') || (auth.user.delegatedPermissions || []).some(p => p.enabled && p.key === 'accounting.approve');
    }
    async render(container) {
        if (!await auth.ensureSensitiveAccess('accounting')) { container.innerHTML = ui.errorState('The Accounting section password is required.'); return; }
        const employer = auth.user.role === 'employer';
        const cashier = this.isCashier();
        container.innerHTML = `<div class="page-header"><div><h1>${cashier ? 'Customer Credit & Branch Expenses' : 'Accounting'}</h1><p class="text-secondary">${cashier ? 'Record customer credit activity and submit expenses for your branch.' : 'Review company finances, branch expenses, customer credit and loans.'}</p></div></div>
          <div class="stats-grid" id="acct-summary"></div>
          <div class="card mb-4"><div class="card-body"><div class="flex gap-2" style="align-items:end;flex-wrap:wrap">
            ${employer ? `<div class="form-group"><label for="acct-branch-filter">Branch</label><select id="acct-branch-filter"><option value="">All branches</option></select></div>` : ''}
            <div class="form-group"><label for="acct-start">From</label><input id="acct-start" type="date"></div>
            <div class="form-group"><label for="acct-end">To</label><input id="acct-end" type="date"></div>
            <div class="form-group"><label for="acct-period">Quick period</label><select id="acct-period"><option value="">Custom dates</option><option value="today">Today</option><option value="week">This week</option><option value="month">This month</option><option value="year">This year</option></select></div>
            <div class="form-group"><label for="acct-status">Status</label><select id="acct-status"><option value="">All statuses</option><option value="approved">Approved</option><option value="pending">Pending approval</option><option value="rejected">Rejected</option></select></div>
            <button class="btn btn-secondary" onclick="pageAccounting.load()">Apply filters</button>
            <button class="btn btn-secondary" onclick="pageAccounting.exportCsv()">Download CSV</button>
          </div></div></div>
          <div class="card"><div class="card-header"><h3>${cashier ? 'Branch customer and expense ledger' : 'Company financial ledger'}</h3>${this.canCreate() ? '<button class="btn btn-primary" onclick="pageAccounting.showCreate()">Record Entry</button>' : ''}</div>
          <div class="card-body"><div id="acct-table">${ui.loader()}</div></div></div>
          ${cashier ? '' : `<div class="card mt-4"><div class="card-header"><h3>Double-entry ledger and financial statements</h3><div class="flex gap-2" style="flex-wrap:wrap">${auth.user.role==='employer' ? '<button class="btn btn-secondary" onclick="pageAccounting.backfillLedger()">Post existing approved entries</button><button class="btn btn-secondary" onclick="pageAccounting.backfillReceipts()">Post existing confirmed receipts</button>' : ''}${this.canCreate() ? '<button class="btn btn-primary" onclick="pageAccounting.showJournalModal()">New Journal Entry</button>' : ''}</div></div><div class="card-body"><div class="flex gap-2" style="align-items:end;flex-wrap:wrap"><div class="form-group"><label>Report</label><select id="ledger-report-type"><option value="trial-balance">Trial Balance</option><option value="income-statement">Income Statement</option><option value="balance-sheet">Balance Sheet</option></select></div><div class="form-group"><label>From</label><input type="date" id="ledger-start" value="${new Date(new Date().getFullYear(),0,1).toISOString().slice(0,10)}"></div><div class="form-group"><label>As of / To</label><input type="date" id="ledger-end" value="${new Date().toISOString().slice(0,10)}"></div><button class="btn btn-secondary" onclick="pageAccounting.loadFormalReport()">Run report</button><button class="btn btn-secondary" onclick="pageAccounting.downloadFormalReport()">Download CSV</button></div><div id="ledger-report-result" class="mt-3">Choose Run report to view posted journal balances.</div><div id="ledger-pending-approvals" class="mt-4"></div><div id="ledger-journal-history" class="mt-4"></div><div id="ledger-fiscal-periods" class="mt-4"></div></div></div>`}`;
        const ledgerResult = document.getElementById('ledger-report-result');
        if (ledgerResult && !document.getElementById('ledger-analysis-result')) ledgerResult.insertAdjacentHTML('beforebegin', '<div class="card mt-3"><div class="card-header"><h4>Ledger analysis</h4></div><div class="card-body"><label>Group by <select id="ledger-analysis-granularity"><option value="day">Days</option><option value="week">Weeks</option><option value="month" selected>Months</option><option value="year">Years</option></select></label><button class="btn btn-secondary ml-2" onclick="pageAccounting.loadLedgerAnalysis()">Analyze</button><div id="ledger-analysis-result" class="mt-3">Choose a grouping and analyze posted activity.</div></div></div>');
        if (ledgerResult) ledgerResult.insertAdjacentHTML('beforebegin', '<button class="btn btn-warning mb-3" onclick="pageAccounting.closeLedgerSession()"><i class="fas fa-lock"></i> Close daily ledger session</button>');
        document.getElementById('acct-period')?.addEventListener('change', event => {
            const value = event.target.value;
            if (!value) return;
            const now = new Date();
            const start = new Date(now);
            if (value === 'week') start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
            if (value === 'month') start.setDate(1);
            if (value === 'year') start.setMonth(0, 1);
            document.getElementById('acct-start').value = start.toISOString().slice(0, 10);
            document.getElementById('acct-end').value = now.toISOString().slice(0, 10);
            this.load();
        });
        if (employer) {
            try {
                this.branches = (await branchesApi.list()).branches || [];
                const select = document.getElementById('acct-branch-filter');
                select.innerHTML += this.branches.map(b => `<option value="${utils.escapeHtml(b._id)}">${utils.escapeHtml(b.name)}</option>`).join('');
            } catch { this.branches = []; }
        }
        if (!cashier) {
            try { this.ledgerAccounts = (await accountingApi.accounts()).accounts || []; }
            catch (err) { this.ledgerAccounts = []; ui.showToast('warning','Ledger setup unavailable',err.message); }
        }
        await this.load();
        if (!cashier) { await this.loadPeriods(); await this.loadAccountingControls(); }
    }
    async loadAccountingControls() {
        let box=document.getElementById('ledger-controls');
        if (!box) { const anchor=document.getElementById('ledger-fiscal-periods'); if (!anchor) return; anchor.insertAdjacentHTML('afterend','<div id="ledger-controls" class="mt-4"></div>'); box=document.getElementById('ledger-controls'); }
        try { const [configRes,banksRes,recsRes]=await Promise.all([accountingApi.configuration(),accountingApi.bankAccounts(),accountingApi.reconciliations()]); const config=configRes.config||{}; const banks=banksRes.accounts||[]; const recs=recsRes.reconciliations||[];
            box.innerHTML=`<h4>Accounting controls</h4><p class="text-secondary">Configure tax and reporting rules and review bank reconciliation status.</p><div class="flex gap-2"><button class="btn btn-secondary" id="acct-config-button">Accounting configuration</button><button class="btn btn-secondary" id="bank-account-button">Add bank account</button><button class="btn btn-secondary" id="bank-reconcile-button" ${banks.length?'':'disabled'}>Reconcile statement</button></div><p class="text-secondary mt-2"><strong>Bank accounts:</strong> ${banks.map(b=>`${utils.escapeHtml(b.name)} (${utils.escapeHtml(b.currency)})`).join(', ')||'None configured'}<br><strong>Recent reconciliations:</strong> ${recs.slice(0,3).map(r=>`${utils.escapeHtml(r.bankAccount?.name||'Bank')} — ${ui.statusBadge(r.status)} — difference ${ui.formatCurrency(r.difference)}`).join('<br>')||'None'}</p>`;
            const reconciliationDetails=document.createElement('details'); reconciliationDetails.className='mt-2'; reconciliationDetails.innerHTML=`<summary>Reconciliation review (${recs.length})</summary>${recs.slice(0,10).map(row=>`<div class="border p-2 mt-2"><strong>${utils.escapeHtml(row.bankAccount?.name||'Bank account')}</strong> · ${ui.statusBadge(row.status)}<div>Statement movement ${ui.formatCurrency(row.statementMovement||0)}; ledger movement ${ui.formatCurrency(row.matchedMovement||0)}; balance difference ${ui.formatCurrency(row.difference)}; statement-line difference ${ui.formatCurrency(row.statementDifference||0)}; unmatched lines ${Number(row.unmatchedStatementLines||0)}.</div>${row.statementLines?.length?`<details><summary>Statement lines (${row.statementLines.length})</summary>${row.statementLines.map(line=>`<div>${ui.formatDate(line.date)} · ${utils.escapeHtml(line.description)} · ${ui.formatCurrency(line.amount)} · ${line.matchedJournalEntry?'matched':'unmatched'}</div>`).join('')}</details>`:''}</div>`).join('')||'<p class="text-secondary">No reconciliations saved yet.</p>'}`; box.appendChild(reconciliationDetails);
            document.getElementById('acct-config-button').onclick=()=>this.showAccountingConfiguration(config); document.getElementById('bank-account-button').onclick=()=>this.showBankAccountModal(); document.getElementById('bank-reconcile-button').onclick=()=>this.showBankStatementImportModal(banks);
            if (auth.user.role==='employer') { const classifyButton=document.createElement('button'); classifyButton.className='btn btn-secondary'; classifyButton.textContent='Classify cash flows'; classifyButton.onclick=()=>this.showCashFlowClassification(); document.getElementById('acct-config-button').parentElement.appendChild(classifyButton); }
        } catch(err) { box.innerHTML=ui.errorState(err.message); }
    }
    showAccountingConfiguration(config) { ui.showModal('Accounting configuration', `<p class="text-secondary">Tax rates are configuration only; receipts and journals still require jurisdiction-specific review.</p><div class="form-group"><label>Base currency</label><input id="acct-base-currency" value="${utils.escapeHtml(config.baseCurrency||'XAF')}" maxlength="3"></div><div class="form-group"><label>Reporting currencies</label><input id="acct-reporting-currencies" value="${utils.escapeHtml((config.reportingCurrencies||['XAF']).join(', '))}"></div><div class="form-group"><label>Tax registration number</label><input id="acct-tax-number" value="${utils.escapeHtml(config.taxRegistrationNumber||'')}"></div><div class="form-group"><label>Tax rates JSON</label><textarea id="acct-tax-rates" rows="6">${utils.escapeHtml(JSON.stringify(config.taxRates||[],null,2))}</textarea></div>`, '<button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button><button class="btn btn-primary" onclick="pageAccounting.saveAccountingConfiguration()">Save</button>'); }
    showCashFlowClassification() { const accounts=(this.ledgerAccounts||[]).filter(a=>!['1000','1010'].includes(a.code)); const categories=['operating','investing','financing','unclassified']; const rows=accounts.map(a=>`<label class="form-group grid grid-cols-2 gap-2"><span>${utils.escapeHtml(a.code)} · ${utils.escapeHtml(a.name)}</span><select data-cash-flow-account="${utils.escapeHtml(a._id)}">${categories.map(category=>`<option value="${category}" ${(a.cashFlowCategory||'unclassified')===category?'selected':''}>${category}</option>`).join('')}</select></label>`).join(''); ui.showModal('Cash-flow classifications', `<p class="text-secondary">Choose how each non-cash ledger account is reported. This changes presentation only. Ask an accountant to review classifications.</p>${rows||'<p>No accounts are available.</p>'}`, '<button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button><button class="btn btn-primary" onclick="pageAccounting.saveCashFlowClassification()">Save classifications</button>'); }
    async saveCashFlowClassification() { try { const selects=[...document.querySelectorAll('[data-cash-flow-account]')]; for (const select of selects) await accountingApi.updateCashFlowCategory(select.dataset.cashFlowAccount,select.value); this.ledgerAccounts=(await accountingApi.accounts()).accounts||[]; ui.closeModal(); ui.showToast('success','Cash-flow classifications saved','The statement will use the updated account categories.'); } catch(err) { ui.showToast('error','Could not save classifications',err.message); } }
    async saveAccountingConfiguration() { try { const taxRates=JSON.parse(document.getElementById('acct-tax-rates').value||'[]'); await accountingApi.updateConfiguration({baseCurrency:document.getElementById('acct-base-currency').value,reportingCurrencies:document.getElementById('acct-reporting-currencies').value.split(',').map(v=>v.trim()).filter(Boolean),taxRegistrationNumber:document.getElementById('acct-tax-number').value,taxRates}); ui.closeModal(); ui.showToast('success','Accounting configuration saved','Tax and currency settings were updated.'); await this.loadAccountingControls(); } catch(err) { ui.showToast('error','Could not save configuration',err.message); } }
    showBankAccountModal() { const options=(this.branches||[]).map(b=>`<option value="${utils.escapeHtml(b._id)}">${utils.escapeHtml(b.name)}</option>`).join(''); ui.showModal('Add bank account', `<div class="form-group"><label>Name</label><input id="bank-name" required placeholder="Main operating account"></div><div class="form-group"><label>Bank</label><input id="bank-institution"></div><div class="form-group"><label>Masked account number</label><input id="bank-number" placeholder="••••1234"></div><div class="form-group"><label>Branch</label><select id="bank-branch">${options}</select></div><div class="form-group"><label>Currency</label><input id="bank-currency" value="XAF" maxlength="3"></div><div class="form-group"><label>Opening balance</label><input id="bank-opening" type="number" step="0.01" value="0"></div>`, '<button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button><button class="btn btn-primary" onclick="pageAccounting.createBankAccount()">Save</button>'); }
    async createBankAccount() { try { await accountingApi.createBankAccount({name:document.getElementById('bank-name').value,bankName:document.getElementById('bank-institution').value,accountNumberMasked:document.getElementById('bank-number').value,branchId:document.getElementById('bank-branch').value,currency:document.getElementById('bank-currency').value,openingBalance:Number(document.getElementById('bank-opening').value||0)}); ui.closeModal(); ui.showToast('success','Bank account saved','The account is ready for reconciliation.'); await this.loadAccountingControls(); } catch(err) { ui.showToast('error','Could not save bank account',err.message); } }
    showBankReconciliationModal(banks) { const options=banks.map(b=>`<option value="${utils.escapeHtml(b._id)}">${utils.escapeHtml(b.name)} (${utils.escapeHtml(b.currency)})</option>`).join(''); ui.showModal('Reconcile bank statement', `<div class="form-group"><label>Bank account</label><select id="recon-bank">${options}</select></div><div class="grid-2"><div class="form-group"><label>Statement start</label><input id="recon-start" type="date"></div><div class="form-group"><label>Statement end</label><input id="recon-end" type="date"></div></div><div class="grid-2"><div class="form-group"><label>Opening balance</label><input id="recon-opening" type="number" step="0.01"></div><div class="form-group"><label>Closing balance</label><input id="recon-closing" type="number" step="0.01"></div></div><div class="form-group"><label>Posted bank journal IDs, comma separated</label><input id="recon-journals"></div><div class="form-group"><label>Notes</label><textarea id="recon-notes"></textarea></div>`, '<button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button><button class="btn btn-primary" onclick="pageAccounting.reconcileBank()">Reconcile</button>'); }
    async reconcileBank() { try { const result=await accountingApi.reconcileBank({bankAccountId:document.getElementById('recon-bank').value,statementStart:document.getElementById('recon-start').value,statementEnd:document.getElementById('recon-end').value,openingBalance:Number(document.getElementById('recon-opening').value),closingBalance:Number(document.getElementById('recon-closing').value),journalEntryIds:document.getElementById('recon-journals').value.split(',').map(v=>v.trim()).filter(Boolean),notes:document.getElementById('recon-notes').value}); ui.closeModal(); ui.showToast(result.reconciliation.status==='reconciled'?'success':'warning','Bank reconciliation saved',`Difference: ${ui.formatCurrency(result.reconciliation.difference)}`); await this.loadAccountingControls(); } catch(err) { ui.showToast('error','Could not reconcile bank statement',err.message); } }
    showBankStatementImportModal(banks) {
        const options = banks.map(bank => `<option value="${utils.escapeHtml(bank._id)}">${utils.escapeHtml(bank.name)} (${utils.escapeHtml(bank.currency)})</option>`).join('');
        this.pendingBankStatement = null;
        ui.showModal('Import and reconcile bank statement', `<p class="text-secondary">Upload a CSV with date and amount columns, or date plus debit and credit columns. Dates must be YYYY-MM-DD or DD/MM/YYYY. For a single Amount column, deposits/inflows must be positive and withdrawals/outflows negative. Statement lines are matched to posted journals by amount, reference, bank account, and a one-day date window. Unmatched lines keep the reconciliation in draft.</p><div class="form-group"><label>Bank account</label><select id="recon-bank">${options}</select></div><div class="grid-2"><div class="form-group"><label>Statement start</label><input id="recon-start" type="date" required></div><div class="form-group"><label>Statement end</label><input id="recon-end" type="date" required></div></div><div class="grid-2"><div class="form-group"><label>Opening balance</label><input id="recon-opening" type="number" step="0.01" required></div><div class="form-group"><label>Closing balance</label><input id="recon-closing" type="number" step="0.01" required></div></div><div class="form-group"><label>Statement CSV</label><input id="recon-csv" type="file" accept=".csv,text/csv"></div><div class="form-group"><label>Notes</label><textarea id="recon-notes" maxlength="500"></textarea></div><div id="recon-preview" class="mt-3"></div>`, `<button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button><button class="btn btn-secondary" onclick="pageAccounting.previewBankStatement()">Preview matches</button>${this.canApprove() ? '<button class="btn btn-primary" onclick="pageAccounting.commitBankStatement()">Save reconciliation</button>' : ''}`);
    }
    async previewBankStatement() {
        try {
            const file = document.getElementById('recon-csv')?.files?.[0];
            if (!file) throw new Error('Choose a CSV statement file first.');
            const statementStart = document.getElementById('recon-start').value; const statementEnd = document.getElementById('recon-end').value;
            if (!statementStart || !statementEnd || statementEnd < statementStart) throw new Error('Choose a valid statement date range first.');
            const result = await accountingApi.importBankStatement({ bankAccountId: document.getElementById('recon-bank').value, statementStart, statementEnd, csvText: await file.text() });
            this.pendingBankStatement = { bankAccountId: document.getElementById('recon-bank').value, statementStart, statementEnd, lines: result.lines || [] };
            const preview = document.getElementById('recon-preview');
            preview.innerHTML = `<p>${this.pendingBankStatement.lines.length} statement lines parsed; ${this.pendingBankStatement.lines.filter(line => line.matchedJournalEntry).length} matched and ${this.pendingBankStatement.lines.filter(line => !line.matchedJournalEntry).length} need review. Check any suggested matches before saving.</p><div style="max-height:260px;overflow:auto"><table class="table"><thead><tr><th>Date</th><th>Description</th><th>Reference</th><th>Amount</th><th>Journal match</th></tr></thead><tbody>${this.pendingBankStatement.lines.map((line,index) => `<tr><td>${ui.formatDate(line.date)}</td><td>${utils.escapeHtml(line.description)}</td><td>${utils.escapeHtml(line.reference)}</td><td>${ui.formatCurrency(line.amount)}</td><td>${line.matchedJournalEntry ? `<span class="text-success">Auto matched ${utils.escapeHtml(String(line.matchedJournalEntry))}</span>` : line.candidateJournalEntries?.length ? `<select data-recon-line-match="${index}"><option value="">Leave unmatched</option>${line.candidateJournalEntries.map(entry => `<option value="${utils.escapeHtml(String(entry._id))}">${ui.formatDate(entry.entryDate)} · ${utils.escapeHtml(entry.reference||'no reference')} · ${utils.escapeHtml(entry.memo||'Journal')} · ${utils.escapeHtml(String(entry._id))}</option>`).join('')}</select>` : '<span class="text-warning">No amount match found</span>'}</td></tr>`).join('')}</tbody></table></div><p class="text-sm text-secondary">A manual match confirms the selected journal by amount and statement context. The system validates the bank movement amount before saving.</p>`;
            ui.showToast('success', 'Statement preview ready', `${this.pendingBankStatement.lines.length} lines parsed.`);
        } catch (err) { ui.showToast('error', 'Statement could not be imported', err.message); }
    }
    async commitBankStatement() {
        try {
            if (!this.pendingBankStatement) throw new Error('Preview the CSV matches before saving the reconciliation.');
            document.querySelectorAll('[data-recon-line-match]').forEach(select => { const line=this.pendingBankStatement.lines[Number(select.dataset.reconLineMatch)]; if(select.value&&line){line.matchedJournalEntry=select.value;line.matchMethod='manual';} });
            const result = await accountingApi.commitBankReconciliation({ ...this.pendingBankStatement, openingBalance: Number(document.getElementById('recon-opening').value), closingBalance: Number(document.getElementById('recon-closing').value), notes: document.getElementById('recon-notes').value });
            ui.closeModal();
            const reconciliation = result.reconciliation;
            ui.showToast(reconciliation.status === 'reconciled' ? 'success' : 'warning', reconciliation.status === 'reconciled' ? 'Statement reconciled' : 'Reconciliation saved as draft', `Ledger difference ${ui.formatCurrency(reconciliation.difference)}; statement-line difference ${ui.formatCurrency(reconciliation.statementDifference)}; ${reconciliation.unmatchedStatementLines} unmatched line(s).`);
            await this.loadAccountingControls();
        } catch (err) { ui.showToast('error', 'Reconciliation could not be saved', err.message); }
    }
    async loadPeriods() {
        const box=document.getElementById('ledger-fiscal-periods');if(!box)return;
        try{const {periods=[]}=await accountingApi.periods();box.innerHTML=`<h4>Fiscal periods</h4><p class="text-secondary">Closing a period prevents new accounting activity from being posted with dates inside it. Only the Employer may create or close periods.</p>${auth.user.role==='employer'?'<button class="btn btn-secondary" id="fiscal-period-create">Create period</button>':''}<div style="overflow:auto"><table class="table"><thead><tr><th>Period</th><th>Range</th><th>Status</th><th>Closed by/reason</th><th></th></tr></thead><tbody>${periods.map(p=>`<tr><td>${utils.escapeHtml(p.name)}</td><td>${ui.formatDate(p.startDate)} – ${ui.formatDate(p.endDate)}</td><td>${ui.statusBadge(p.status)}</td><td>${utils.escapeHtml(p.closeReason||'')}</td><td>${auth.user.role==='employer'&&p.status==='open'?`<button class="btn btn-sm btn-warning" data-close-period="${p._id}">Close period</button>`:''}</td></tr>`).join('')||'<tr><td colspan="5">No fiscal periods configured.</td></tr>'}</tbody></table></div>`;
            document.getElementById('fiscal-period-create')?.addEventListener('click',async()=>{const name=prompt('Fiscal period name:');if(!name)return;const startDate=prompt('Start date (YYYY-MM-DD):');const endDate=prompt('End date (YYYY-MM-DD):');try{await accountingApi.createPeriod({name,startDate,endDate});await this.loadPeriods();}catch(e){ui.showToast('error','Could not create period',e.message);}});
            box.querySelectorAll('[data-close-period]').forEach(b=>b.onclick=async()=>{const reason=prompt('Reason for closing this period (minimum 5 characters):');if(!reason)return;try{await accountingApi.closePeriod(b.dataset.closePeriod,reason);await this.loadPeriods();}catch(e){ui.showToast('error','Could not close period',e.message);}});
        }catch(err){box.innerHTML=ui.errorState(err.message);}
    }
    filters() {
        return {
            branchId: document.getElementById('acct-branch-filter')?.value || '',
            startDate: document.getElementById('acct-start')?.value || '',
            endDate: document.getElementById('acct-end')?.value || '',
            status: document.getElementById('acct-status')?.value || ''
        };
    }
    async load() {
        try {
            const res = await accountingApi.list(this.filters());
            this.entries = res.entries || []; this.summary = res.summary || {};
            const s = this.summary; const cashier = this.isCashier();
            const cards = cashier
                ? [['Customer credit due', s.creditReceivable], ['Approved branch expenses', s.expenses], ['Expenses awaiting approval', s.pendingExpenses]]
                : [['Sales', s.sales], ['Other income', s.income], ['Expenses', s.expenses], ['Net cash movement', s.balance], ['Customer credit due', s.creditReceivable]];
            if (this.canViewLoans()) cards.push(['Loans payable', s.loansPayable], ['Loans to collect', s.loansReceivable]);
            document.getElementById('acct-summary').innerHTML = cards.map(([label,n]) => `<div class="stat-card"><div class="stat-content"><div class="stat-value">${ui.formatCurrency(n || 0)}</div><div class="stat-label">${label}</div></div></div>`).join('');
            const headers = [
                {key:'date',label:'Date',format:v=>ui.formatDate(v)}, {key:'type',label:'Entry'}, {key:'category',label:'Category'},
                {key:'counterparty',label:'Customer / Counterparty'}, {key:'description',label:'Description'}, {key:'amount',label:'Amount',format:v=>ui.formatCurrency(v)},
                ...(!cashier ? [{key:'branch',label:'Branch',format:v=>v?.name || '-'}] : []),
                {key:'createdBy',label:'Recorded by',format:v=>v ? `${v.firstName || ''} ${v.lastName || ''}`.trim() : '-'},
                {key:'paymentConfirmedBy',label:'Paid by',format:v=>v ? `${v.firstName || ''} ${v.lastName || ''}`.trim() : '-'},
                {key:'status',label:'Status',format:v=>ui.statusBadge(v)}
            ];
            const actions = this.canApprove() ? [
                {icon:'fa-check',title:'Approve',class:'text-success',condition:r=>r.status==='pending' && r.createdBy?._id !== auth.user._id,handler:'pageAccounting.approve'},
                {icon:'fa-times',title:'Reject',class:'text-danger',condition:r=>r.status==='pending' && r.createdBy?._id !== auth.user._id,handler:'pageAccounting.reject'}
            ] : [];
            document.getElementById('acct-table').innerHTML = this.entries.length ? ui.generateTable(headers,this.entries,{actions}) : ui.emptyState('No accounting entries match these filters','fa-book');
            if (!this.isCashier()) await this.loadFormalReport();
        } catch(err) { document.getElementById('acct-table').innerHTML = ui.errorState(err.message); }
    }
    showCreate() {
        const cashier = this.isCashier();
        const opts = this.branches.map(b=>`<option value="${utils.escapeHtml(b._id)}">${utils.escapeHtml(b.name)}</option>`).join('');
        const loanTypes = this.canViewLoans() ? '<option value="loan_received">Loan received</option><option value="loan_repayment">Loan repayment</option><option value="loan_issued">Loan issued</option><option value="loan_recovered">Loan recovered</option>' : '';
        const types = cashier
            ? `<option value="credit_sale">Customer credit sale (amount owed)</option><option value="credit_payment">Customer credit payment received</option><option value="expense">Branch expense (requires approval)</option>${loanTypes}`
            : `<option value="income">Income</option><option value="expense">Expense</option><option value="credit_sale">Customer credit sale (due)</option><option value="credit_payment">Customer credit payment</option>${loanTypes}`;
        ui.showModal(cashier ? 'Record customer activity or branch expense' : 'Record accounting entry', `<div class="form-group"><label>Entry type</label><select id="ac-type">${types}</select></div>
          <div class="form-group"><label>Category</label><input id="ac-category" required maxlength="80" placeholder="Customer credit, utilities, transport, rent…"></div>
          <div class="form-group"><label>Customer / counterparty</label><input id="ac-counterparty" maxlength="160" placeholder="Customer or payee name"></div>
          <div class="form-group"><label>Amount</label><input id="ac-amount" type="number" min="0.01" step="0.01" required></div>
          <div class="form-group"><label>Date</label><input id="ac-date" type="date" value="${new Date().toISOString().slice(0,10)}" required></div>
          ${auth.user.role==='employer'?`<div class="form-group"><label>Branch</label><select id="ac-branch" required>${opts}</select></div>`:''}
          <div class="form-group"><label>Receipt / reference number</label><input id="ac-reference" maxlength="120"></div><div class="form-group"><label>Notes</label><textarea id="ac-description" maxlength="500"></textarea></div>`,
          `<button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button><button class="btn btn-primary" onclick="pageAccounting.create()">Save Entry</button>`);
    }
    async create() {
        try {
            await accountingApi.create({type:document.getElementById('ac-type').value,category:document.getElementById('ac-category').value,amount:Number(document.getElementById('ac-amount').value),date:document.getElementById('ac-date').value,branchId:document.getElementById('ac-branch')?.value || auth.user.branch,reference:document.getElementById('ac-reference').value,counterparty:document.getElementById('ac-counterparty').value,description:document.getElementById('ac-description').value});
            ui.closeModal(); ui.showToast('success','Saved','Entry recorded'); await this.load();
        } catch(err) { ui.showToast('error','Could not save',err.message); }
    }
    async decide(i, status) {
        const entry=this.entries[i]; if(!entry) return;
        try { await accountingApi.decide(entry._id,status); ui.showToast('success',status==='approved'?'Expense approved':'Entry rejected','Decision recorded in the audit trail.'); await this.load(); }
        catch(err) { ui.showToast('error','Could not update entry',err.message); }
    }
    approve(i) { return this.decide(i,'approved'); }
    reject(i) { return this.decide(i,'rejected'); }
    async loadLedgerAnalysis() {
        const box = document.getElementById('ledger-analysis-result'); if (!box) return;
        try { const result = await accountingApi.analysis({ granularity: document.getElementById('ledger-analysis-granularity')?.value || 'month', startDate: document.getElementById('ledger-start')?.value, endDate: document.getElementById('ledger-end')?.value, branchId: this.filters().branchId }); const totals = result.totals || {}; box.innerHTML = `<div class="stats-grid"><div class="stat-card"><div class="stat-value">${ui.formatCurrency(totals.income)}</div><div class="stat-label">Income</div></div><div class="stat-card"><div class="stat-value">${ui.formatCurrency(totals.expenses)}</div><div class="stat-label">Expenses</div></div><div class="stat-card"><div class="stat-value">${ui.formatCurrency(totals.net)}</div><div class="stat-label">Net result</div></div></div>${ui.generateTable([{key:'period',label:'Period'},{key:'debits',label:'Debits',format:v=>ui.formatCurrency(v)},{key:'credits',label:'Credits',format:v=>ui.formatCurrency(v)},{key:'income',label:'Income',format:v=>ui.formatCurrency(v)},{key:'expenses',label:'Expenses',format:v=>ui.formatCurrency(v)},{key:'net',label:'Net',format:v=>ui.formatCurrency(v)}], result.rows || [])}`; } catch (err) { box.innerHTML = ui.errorState(err.message); }
    }
    async closeLedgerSession() { const date=document.getElementById('ledger-end')?.value || new Date().toISOString().slice(0,10); const reason=prompt(`Close the ledger session for ${date}. Reason:`,'Daily review completed'); if(!reason||reason.trim().length<3)return; try { await accountingApi.closeLedgerSession({date,reason,branchId:this.filters().branchId}); ui.showToast('success','Ledger session closed','New journal postings for this day are now blocked.'); } catch(err) { ui.showToast('error','Could not close ledger session',err.message); } }
    async loadFormalReport() {
        const type = document.getElementById('ledger-report-type')?.value || 'trial-balance';
        const params = { branchId: this.filters().branchId, startDate: document.getElementById('ledger-start')?.value || '', endDate: document.getElementById('ledger-end')?.value || '' };
        try {
            const [report, pending, history] = await Promise.all([accountingApi.report(type, params), this.canApprove() ? accountingApi.journals({status:'pending'}) : Promise.resolve({entries:[]}), accountingApi.journals({status:'posted', ...params})]);
            this.formalReport = report;
            const result = document.getElementById('ledger-report-result');
            const rows = report.accounts || [];
            const headers = [{key:'code',label:'Code'},{key:'name',label:'Account'},{key:'accountType',label:'Type'},{key:'debitBalance',label:'Debit',format:v=>ui.formatCurrency(v)},{key:'creditBalance',label:'Credit',format:v=>ui.formatCurrency(v)}];
            const totals = report.totals || {};
            result.innerHTML = `<div class="stats-grid"><div class="stat-card"><div class="stat-content"><div class="stat-value">${ui.formatCurrency(totals.debits)}</div><div class="stat-label">Debit total</div></div></div><div class="stat-card"><div class="stat-content"><div class="stat-value">${ui.formatCurrency(totals.credits)}</div><div class="stat-label">Credit total</div></div></div>${type==='income-statement'?`<div class="stat-card"><div class="stat-content"><div class="stat-value">${ui.formatCurrency(totals.netIncome)}</div><div class="stat-label">Net income</div></div></div>`:''}${totals.inBalance !== null ? `<div class="stat-card"><div class="stat-content"><div class="stat-value">${totals.inBalance ? 'Balanced' : 'Out of balance'}</div><div class="stat-label">Ledger check</div></div></div>` : ''}</div>${ui.generateTable(headers,rows)}`;
            const pendingRows = pending.entries || [];
            const approvalActions = [{icon:'fa-check',title:'Post',class:'text-success',handler:'pageAccounting.decideJournalPosted'},{icon:'fa-times',title:'Reject',class:'text-danger',handler:'pageAccounting.decideJournalRejected'}];
            document.getElementById('ledger-pending-approvals').innerHTML = this.canApprove() && pendingRows.length ? `<h4>Journal entries awaiting approval</h4>${ui.generateTable([{key:'entryDate',label:'Date',format:v=>ui.formatDate(v)},{key:'memo',label:'Memo'},{key:'totalDebit',label:'Amount',format:v=>ui.formatCurrency(v)},{key:'createdBy',label:'Created by',format:v=>v?`${v.firstName||''} ${v.lastName||''}`:'-'}],pendingRows,{actions:approvalActions})}` : '';
            this.pendingJournals = pendingRows;
            const historyRows = history.entries || [];
            this.journalHistory = historyRows;
            const reversalActions=this.canApprove()?[{icon:'fa-undo',title:'Reverse with reason',class:'text-danger',condition:r=>!r.reversedBy&&r.source!=='reversal',handler:'pageAccounting.reverseJournal'}]:[];
            document.getElementById('ledger-journal-history').innerHTML = `<h4>Posted journal history</h4>${historyRows.length ? ui.generateTable([{key:'entryDate',label:'Date',format:v=>ui.formatDate(v)},{key:'memo',label:'Memo'},{key:'reference',label:'Reference'},{key:'source',label:'Source'},{key:'branch',label:'Branch',format:v=>v?.name||'-'},{key:'totalDebit',label:'Debits',format:v=>ui.formatCurrency(v)},{key:'totalCredit',label:'Credits',format:v=>ui.formatCurrency(v)},{key:'reversalOf',label:'Reversal of',format:v=>v?'Reversed entry':'-'}],historyRows,{actions:reversalActions}) : '<p class="text-secondary">No posted journal entries in this date range.</p>'}`;
        } catch(err) { const result=document.getElementById('ledger-report-result'); if(result) result.innerHTML=ui.errorState(err.message); }
    }
    async decideJournal(index, status) {
        const entry = this.pendingJournals?.[index]; if (!entry) return;
        try { await accountingApi.decideJournal(entry._id || entry.id,status); ui.showToast('success','Journal updated',status==='posted'?'Entry posted to the ledger':'Entry rejected'); await this.loadFormalReport(); }
        catch(err) { ui.showToast('error','Could not update journal',err.message); }
    }
    decideJournalPosted(i) { return this.decideJournal(i,'posted'); }
    decideJournalRejected(i) { return this.decideJournal(i,'rejected'); }
    async reverseJournal(i) { const entry=this.journalHistory?.[i];if(!entry)return;const reason=prompt('Explain why this posted entry must be reversed (minimum five characters):');if(!reason||reason.trim().length<5)return;try{await accountingApi.reverseJournal(entry._id,reason.trim());ui.showToast('success','Journal reversed','A dated compensating entry was posted. The original entry remains in the audit trail.');await this.loadFormalReport();}catch(err){ui.showToast('error','Could not reverse journal',err.message);} }
    showJournalModal() {
        const accounts = this.ledgerAccounts || [];
        const accountOptions = accounts.map(a=>`<option value="${utils.escapeHtml(a.code)}">${utils.escapeHtml(a.code)} · ${utils.escapeHtml(a.name)}</option>`).join('');
        const branchOptions = this.branches.map(b=>`<option value="${utils.escapeHtml(b._id)}">${utils.escapeHtml(b.name)}</option>`).join('');
        ui.showModal('New double-entry journal', `<p class="text-secondary">Enter an equal debit and credit. Journal entries are immutable after posting; corrections require a reversing entry.</p><div class="form-group"><label>Branch</label>${auth.user.role==='employer'?`<select id="journal-branch">${branchOptions}</select>`:'<input value="Your assigned branch" disabled>'}</div><div class="form-group"><label>Date</label><input id="journal-date" type="date" value="${new Date().toISOString().slice(0,10)}"></div><div class="form-group"><label>Memo</label><input id="journal-memo" maxlength="500" required></div><div class="form-group"><label>Reference</label><input id="journal-reference" maxlength="120"></div><div class="form-group"><label>Debit account</label><select id="journal-debit-account">${accountOptions}</select></div><div class="form-group"><label>Credit account</label><select id="journal-credit-account">${accountOptions}</select></div><div class="form-group"><label>Amount</label><input id="journal-amount" type="number" min="0.01" step="0.01"></div>`,`<button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button><button class="btn btn-primary" onclick="pageAccounting.createJournal()">Save journal</button>`);
    }
    async createJournal() {
        const amount = Number(document.getElementById('journal-amount').value);
        const debitCode = document.getElementById('journal-debit-account').value;
        const creditCode = document.getElementById('journal-credit-account').value;
        if (!amount || amount <= 0 || debitCode === creditCode) return ui.showToast('warning','Check journal','Enter a positive amount and select two different accounts.');
        try {
            await accountingApi.createJournal({branchId:document.getElementById('journal-branch')?.value || auth.user.branch,entryDate:document.getElementById('journal-date').value,memo:document.getElementById('journal-memo').value,reference:document.getElementById('journal-reference').value,lines:[{accountCode:debitCode,debit:amount,credit:0},{accountCode:creditCode,debit:0,credit:amount}]});
            ui.closeModal(); ui.showToast('success','Journal saved','Balanced journal entry recorded.'); await this.loadFormalReport();
        } catch(err) { ui.showToast('error','Could not save journal',err.message); }
    }
    downloadFormalReport() {
        if (!this.formalReport) return ui.showToast('warning','No report','Run a report before downloading.');
        const rows=[['Code','Account','Type','Debit balance','Credit balance'],...(this.formalReport.accounts||[]).map(a=>[a.code,a.name,a.accountType,a.debitBalance,a.creditBalance])];
        const csv=rows.map(row=>row.map(v=>`"${String(v??'').replace(/"/g,'""')}"`).join(',')).join('\r\n');
        const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download=`${this.formalReport.reportType}-${this.formalReport.asOf}.csv`;a.click();URL.revokeObjectURL(url);
    }
    async backfillLedger() {
        if (!confirm('Post all existing approved accounting entries to the double-entry ledger? This is idempotent; entries already posted will be skipped.')) return;
        try { const res=await accountingApi.backfill(); ui.showToast('success','Ledger backfill complete',`${res.result.posted} posted, ${res.result.alreadyPosted} already posted, ${res.result.failed.length} failed`); await this.loadFormalReport(); }
        catch(err) { ui.showToast('error','Backfill failed',err.message); }
    }
    async backfillReceipts() {
        if (!confirm('Post all existing confirmed receipts to the double-entry ledger? If these sales were already manually entered as accounting income, this may double count them. Back up and review first.')) return;
        try { const res=await accountingApi.backfill({includeReceipts:true}); ui.showToast('success','Receipt backfill complete',`${res.result.receiptsPosted} receipts posted, ${res.result.receiptsAlreadyPosted} already posted, ${res.result.failed.length} failed`); await this.loadFormalReport(); }
        catch(err) { ui.showToast('error','Receipt backfill failed',err.message); }
    }
    exportCsv() {
        const rows = [['Date','Type','Category','Customer / Counterparty','Description','Amount','Branch','Created by','Status'], ...this.entries.map(e => [e.date,e.type,e.category,e.counterparty,e.description,e.amount,e.branch?.name || '',`${e.createdBy?.firstName || ''} ${e.createdBy?.lastName || ''}`.trim(),e.status])];
        const csv = rows.map(row => row.map(v => `"${String(v ?? '').replace(/"/g,'""')}"`).join(',')).join('\r\n');
        const url = URL.createObjectURL(new Blob([csv], {type:'text/csv;charset=utf-8'}));
        const a = document.createElement('a'); a.href = url; a.download = `accounting-${new Date().toISOString().slice(0,10)}.csv`; a.click(); URL.revokeObjectURL(url);
    }
}
const pageAccounting = new AccountingPage();
