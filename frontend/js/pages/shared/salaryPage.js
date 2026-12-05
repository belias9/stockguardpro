class SalaryPage {
    constructor() { this.salaries = []; this.selectedEmployee = null; this.employeeRecords = []; this.historyMode = false; }

    async render(container) {
        if (this.selectedEmployee) return this.renderEmployeeRecordPage(container);
        if (auth.user?.role === 'employer' || auth.user?.activeRoles?.includes('accounting') || auth.user?.activeRoles?.includes('manager') || auth.user?.delegatedPermissions?.some(p => p.enabled && p.key === 'payroll.manage')) {
            return this.renderManager(container);
        }
        return this.renderEmployee(container);
    }

    async renderManager(container) {
        container.innerHTML = `
            <div class="card">
                <div class="card-header">
                    <h3><i class="fas fa-money-bill-wave"></i> Salary Management</h3>
                    <div class="flex gap-2"><button class="btn btn-secondary" onclick="pageSalary.toggleHistory()">${this.historyMode ? 'Current month' : 'Previous months'}</button><button class="btn btn-primary" onclick="pageSalary.showGenerateModal()"><i class="fas fa-calculator"></i> Generate</button></div>
                </div>
                <div class="card-body"><div id="salary-table-container">${ui.loader()}</div></div>
            </div>`;
        await this.loadSalaries();
    }

    async loadSalaries() {
        try {
            const now = new Date(); const res = await salaryApi.list(this.historyMode ? { limit: 100 } : { limit: 100, month: now.getMonth() + 1, year: now.getFullYear() });
            this.salaries = res.salaries || [];
            this.renderManagerTable();
        } catch (err) { document.getElementById('salary-table-container').innerHTML = ui.errorState(err.message); }
    }

    renderManagerTable() {
        const c = document.getElementById('salary-table-container');
        if (!this.salaries.length) { c.innerHTML = ui.emptyState('No salaries', 'fa-file-invoice-dollar'); return; }
        const headers = [
            { key: 'employee', label: 'Employee', format: v => v ? `<button class="btn btn-link p-0" onclick="pageSalary.openEmployee('${v._id || v.id}')">${utils.escapeHtml(`${v.firstName} ${v.lastName}`)}</button>` : '-' },
            { key: 'period', label: 'Period' },
            { key: 'baseSalary', label: 'Initial salary', format: v => ui.formatCurrency(v) },
            { key: 'totalGenerated', label: 'Generated', format: v => ui.formatCurrency(v) },
            { key: 'outstandingSalary', label: 'Outstanding', format: v => ui.formatCurrency(v) },
            { key: 'payment', label: 'Status', format: v => ui.statusBadge(v?.status || 'pending') }
        ];
        const actions = [
            { icon: 'fa-eye', title: 'View', class: 'text-primary', handler: 'pageSalary.showSalaryDetail' },
            { icon: 'fa-check', title: 'Pay', class: 'text-success',
              condition: r => r.payment?.status === 'pending', handler: 'pageSalary.showPayModal' }
        ];
        const totals = this.salaries.reduce((s, row) => ({ initial: s.initial + Number(row.baseSalary || 0), generated: s.generated + Number(row.totalGenerated || 0), outstanding: s.outstanding + Number(row.outstandingSalary || 0) }), { initial: 0, generated: 0, outstanding: 0 });
        c.innerHTML = `<div class="stats-grid mb-3"><div class="stat-card"><div class="stat-content"><div class="stat-label">Total initial salary</div><div class="stat-value">${ui.formatCurrency(totals.initial)}</div></div></div><div class="stat-card"><div class="stat-content"><div class="stat-label">Total generated</div><div class="stat-value">${ui.formatCurrency(totals.generated)}</div></div></div><div class="stat-card"><div class="stat-content"><div class="stat-label">Total outstanding</div><div class="stat-value">${ui.formatCurrency(totals.outstanding)}</div></div></div></div>${ui.generateTable(headers, this.salaries, { actions })}`;
    }
    toggleHistory() { this.historyMode = !this.historyMode; this.render(document.getElementById('page-content')); }

    async renderEmployee(container) {
        container.innerHTML = `
            <div class="card">
                <div class="card-header">
                    <h3><i class="fas fa-money-bill-wave"></i> My Salary</h3>
                    <div class="flex gap-2"><button class="btn btn-secondary" onclick="pageSalary.toggleHistory()">${this.historyMode ? 'Current month' : 'Previous months'}</button><button class="btn btn-primary" onclick="pageSalary.showAdvanceModal()"><i class="fas fa-hand-holding-usd"></i> Request Advance</button></div>
                </div>
                <div class="card-body"><div id="my-salary">${ui.loader()}</div></div>
            </div>`;
        await this.loadMySalary();
    }

    async loadMySalary() {
        try {
            const now = new Date(); const res = await salaryApi.list(this.historyMode ? { limit: 50 } : { limit: 50, month: now.getMonth() + 1, year: now.getFullYear() });
            const list = res.salaries || [];
            // The action handlers receive a table index. Keep the exact list
            // used to render the employee table as the page's active salary
            // collection; otherwise View/Confirm/Dispute find no record.
            this.salaries = list;
            this.employeeDebts = res.companyDebts || list[0]?.companyDebts || [];
            const c = document.getElementById('my-salary');
            if (!list.length) { c.innerHTML = ui.emptyState('No salary records', 'fa-file-invoice-dollar'); return; }
            const headers = [
                { key: 'period', label: 'Period' },
                { key: 'baseSalary', label: 'Base', format: v => ui.formatCurrency(v) },
                { key: 'netSalary', label: 'Net', format: v => `<strong class="text-primary">${ui.formatCurrency(v)}</strong>` },
                { key: 'payment', label: 'Status', format: v => ui.statusBadge(v?.status || 'pending') }
            ];
            const totals = list.reduce((s, row) => ({ initial: s.initial + Number(row.baseSalary || 0), generated: s.generated + Number(row.totalGenerated || 0), outstanding: s.outstanding + Number(row.outstandingSalary || row.netSalary || 0) }), { initial: 0, generated: 0, outstanding: 0 });
            c.innerHTML = `<div class="stats-grid mb-3"><div class="stat-card"><div class="stat-content"><div class="stat-label">Initial salary</div><div class="stat-value">${ui.formatCurrency(totals.initial)}</div></div></div><div class="stat-card"><div class="stat-content"><div class="stat-label">Total generated</div><div class="stat-value">${ui.formatCurrency(totals.generated)}</div></div></div><div class="stat-card"><div class="stat-content"><div class="stat-label">Outstanding salary</div><div class="stat-value">${ui.formatCurrency(totals.outstanding)}</div></div></div></div>${this.employeeDebts.length ? `<div class="card mb-3"><div class="card-header"><h3>Company debt</h3></div><div class="card-body">${ui.generateTable([{key:'title',label:'Debt'},{key:'originalAmount',label:'Initial debt',format:v=>ui.formatCurrency(v)},{key:'remainingAmount',label:'Remaining',format:v=>ui.formatCurrency(v)},{key:'monthlyDeduction',label:'Automatic deduction',format:v=>ui.formatCurrency(v)},{key:'reason',label:'Reason'},{key:'status',label:'Status'}],this.employeeDebts,{actions:[{icon:'fa-flag',title:'Dispute debt',class:'text-danger',handler:'pageSalary.disputeDebt'}]})}</div></div>` : ''}${ui.generateTable(headers, list, { actions: [
                { icon: 'fa-eye', title: 'View deductions, bonuses and advances', class: 'text-primary', handler: 'pageSalary.showSalaryDetail' },
                { icon: 'fa-check', title: 'Confirm salary received', class: 'text-success', condition: r => !r.employeeConfirmation?.confirmed, handler: 'pageSalary.confirmSalary' },
                { icon: 'fa-flag', title: 'Dispute salary', class: 'text-danger', condition: r => r.payment?.status !== 'paid' || !r.employeeConfirmation?.confirmed, handler: 'pageSalary.disputeSalary' }
            ]})}`;
        } catch (err) { document.getElementById('my-salary').innerHTML = ui.errorState(err.message); }
    }

    showGenerateModal() {
        const now = new Date();
        ui.showModal('Generate Salaries', `
            <div class="form-group"><label>Month</label>
                <select id="gen-month">${Array.from({length:12},(_,i) => `<option value="${i+1}" ${i === now.getMonth() ? 'selected' : ''}>${new Date(2024,i,1).toLocaleString('default',{month:'long'})}</option>`).join('')}</select>
            </div>
            <div class="form-group"><label>Year</label><input type="number" id="gen-year" value="${now.getFullYear()}"></div>
            `, `
            <button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button>
            <button class="btn btn-primary" onclick="pageSalary.doGenerate()">Generate</button>`);
    }

    async doGenerate() {
        try {
            const res = await salaryApi.generate({
                month: parseInt(document.getElementById('gen-month').value),
                year: parseInt(document.getElementById('gen-year').value)
            });
            ui.closeModal();
            ui.showToast('success', 'Generated', `${res.generated || 0} records created`);
            this.loadSalaries();
        } catch (err) { ui.showToast('error', 'Error', err.message); }
    }

    showSalaryDetail(index) {
        const source = this.selectedEmployee ? this.employeeRecords : this.salaries;
        const s = source[index];
        if (!s) return;
        
        const attendance = s.attendanceSummary || {};
        const earnings = s.earnings || {};
        const deductions = s.deductions || [];
        const advances = s.advances || [];
        
        const deductionsHtml = deductions.map(d => `
            <tr><td>${d.type}</td><td>${d.description || '-'}</td><td class="text-danger">- ${ui.formatCurrency(d.amount)}</td></tr>
        `).join('') || '<tr><td colspan="3" class="text-muted">No deductions</td></tr>';
        
        const advancesHtml = advances.map(a => `
            <tr><td>${ui.formatDate(a.date)}</td><td>${a.reason || '-'}</td><td class="text-warning">- ${ui.formatCurrency(a.amount)}</td></tr>
        `).join('') || '<tr><td colspan="3" class="text-muted">No advances</td></tr>';
        
        const content = `
            <div class="grid-2 gap-3 mb-3">
                <div><p class="text-sm text-secondary">Employee</p>
                    <p class="font-bold">${s.employee?.firstName || ''} ${s.employee?.lastName || ''}</p></div>
                <div><p class="text-sm text-secondary">Period</p>
                    <p class="font-bold">${s.period}</p></div>
            </div>

            <h4 class="mt-3 mb-2">Attendance Summary</h4>
            <div class="grid-3 gap-2">
                <div class="p-2 rounded text-center" style="background:var(--success-light);">
                    <p class="text-xs">Present</p><p class="font-bold text-success">${attendance.presentDays || 0}</p>
                </div>
                <div class="p-2 rounded text-center" style="background:var(--danger-light);">
                    <p class="text-xs">Absent</p><p class="font-bold text-danger">${attendance.absentDays || 0}</p>
                </div>
                <div class="p-2 rounded text-center" style="background:var(--warning-light);">
                    <p class="text-xs">Late</p><p class="font-bold text-warning">${attendance.lateDays || 0}</p>
                </div>
            </div>

            <h4 class="mt-3 mb-2">Earnings</h4>
            <div class="table-container">
                <table>
                    <tr><td>Base Pay</td><td>${ui.formatCurrency(earnings.basePay || 0)}</td></tr>
                    <tr><td>Overtime</td><td>${ui.formatCurrency(earnings.overtimePay || 0)}</td></tr>
                    <tr><td>Bonus</td><td>${ui.formatCurrency(earnings.bonus || 0)}${s.bonusApproval?.reason ? ` <small class="text-muted">(${utils.escapeHtml(s.bonusApproval.reason)})</small>` : ''}</td></tr>
                    <tr class="font-bold"><td>Total Earnings</td><td>${ui.formatCurrency(earnings.totalEarnings || 0)}</td></tr>
                </table>
            </div>

            <h4 class="mt-3 mb-2">Deductions</h4>
            <div class="table-container">
                <table>
                    <thead><tr><th>Type</th><th>Reason</th><th>Amount</th></tr></thead>
                    <tbody>${deductionsHtml}</tbody>
                </table>
            </div>

            <h4 class="mt-3 mb-2">Advances</h4>
            <div class="table-container">
                <table>
                    <thead><tr><th>Date</th><th>Reason</th><th>Amount</th></tr></thead>
                    <tbody>${advancesHtml}</tbody>
                </table>
            </div>

            <div class="mt-3 p-3 rounded" style="background:var(--bg-primary);">
                <div class="flex justify-between"><span class="font-bold">Total Deductions:</span>
                    <span class="font-bold text-danger">${ui.formatCurrency(s.totalDeductions || 0)}</span></div>
                <div class="flex justify-between"><span class="font-bold">Total Advances:</span>
                    <span class="font-bold text-warning">${ui.formatCurrency(s.totalAdvances || 0)}</span></div>
                <div class="flex justify-between mt-2 pt-2" style="border-top:1px solid var(--border-color);">
                    <span class="font-bold text-lg">NET SALARY:</span>
                    <span class="font-bold text-lg text-primary">${ui.formatCurrency(s.netSalary || 0)}</span></div>
            </div>
            ${auth.user.role === 'employer' || auth.user.activeRoles?.includes('manager') ? `<div class="flex gap-2 mt-3"><button class="btn btn-primary" onclick="pageSalary.showBonusModal('${s._id||s.id}')">Add Bonus</button>${auth.user.role==='employer'?`<button class="btn btn-warning" onclick="pageSalary.showDeductionModal('${s._id||s.id}')">Add Deduction</button>`:''}</div>`:''}
            ${auth.user.role==='employer' && s.bonusApproval?.status==='pending'?`<div class="flex gap-2 mt-2"><button class="btn btn-success" onclick="pageSalary.decideBonus('${s._id||s.id}',true)">Approve Bonus (${ui.formatCurrency(earnings.bonus||0)})</button><button class="btn btn-danger" onclick="pageSalary.decideBonus('${s._id||s.id}',false)">Reject Bonus</button></div>`:''}
        `;
        const employeeActions = auth.user?.role === 'employee' ? `<div class="flex gap-2 mt-3"><button class="btn btn-success" onclick="pageSalary.confirmSalary(${index})">Confirm</button><button class="btn btn-danger" onclick="pageSalary.disputeSalary(${index})">Dispute</button></div>` : '';
        ui.showModal(`Salary — ${s.period}`, content + employeeActions);
    }

    async confirmSalary(index) {
        const s = this.selectedEmployee ? this.employeeRecords[index] : this.salaries[index]; if (!s) return;
        try { await salaryApi.confirm(s._id || s.id); ui.showToast('success', 'Confirmed', 'Salary record confirmed'); await this.loadMySalary(); }
        catch (err) { ui.showToast('error', 'Could not confirm salary', err.message); }
    }

    async disputeSalary(index) {
        const s = this.selectedEmployee ? this.employeeRecords[index] : this.salaries[index]; if (!s) return;
        const issue = prompt('Explain the deduction, bonus, advance, or salary issue:');
        if (!issue?.trim()) return;
        try { await salaryApi.dispute(s._id || s.id, { issue: issue.trim() }); ui.showToast('success', 'Dispute submitted', 'The employer or manager has been notified.'); await this.loadMySalary(); }
        catch (err) { ui.showToast('error', 'Could not submit dispute', err.message); }
    }
    async disputeDebt(index) {
        const debt = this.employeeDebts?.[index]; if (!debt) return;
        const reason = prompt('Why do you dispute this company debt?'); if (!reason?.trim()) return;
        try { await salaryApi.disputeDebt(auth.user._id || auth.user.id, debt._id || debt.id, { reason: reason.trim() }); ui.showToast('success', 'Dispute submitted', 'The employer has been notified.'); await this.loadMySalary(); }
        catch (err) { ui.showToast('error', 'Could not dispute debt', err.message); }
    }

    async openEmployee(employeeId) {
        this.selectedEmployee = employeeId;
        try { this.employeeRecords = (await salaryApi.list({ employeeId, limit: 100 })).salaries || []; this.render(document.getElementById('page-content')); }
        catch (err) { this.selectedEmployee = null; ui.showToast('error', 'Could not load employee salary', err.message); }
    }

    renderEmployeeRecordPage(container) {
        const records = this.employeeRecords;
        const employee = records[0]?.employee || {};
        const debts = employee.companyDebts || [];
        container.innerHTML = `<div class="page-header"><div><button class="btn btn-secondary btn-sm" onclick="pageSalary.closeEmployee()">← Back to employees</button><h1>${utils.escapeHtml(`${employee.firstName || ''} ${employee.lastName || ''}`)} salary records</h1></div><div class="flex gap-2"><button class="btn btn-warning" onclick="pageSalary.showDeductionModal('${records[0]?._id || ''}')">Deduction</button><button class="btn btn-primary" onclick="pageSalary.showBonusModal('${records[0]?._id || ''}')">Bonus</button><button class="btn btn-secondary" onclick="pageSalary.showGenerateModal()">Add salary</button><button class="btn btn-danger" onclick="pageSalary.showDebtModal('${employee._id || employee.id}')">Employee debt</button></div></div><div class="card"><div class="card-body">${records.length ? ui.generateTable([{key:'period',label:'Period'},{key:'baseSalary',label:'Initial salary',format:v=>ui.formatCurrency(v)},{key:'totalGenerated',label:'Generated',format:v=>ui.formatCurrency(v)},{key:'outstandingSalary',label:'Outstanding',format:v=>ui.formatCurrency(v)},{key:'payment',label:'Status',format:v=>ui.statusBadge(v?.status||'pending')}],records,{actions:[{icon:'fa-eye',title:'View details',class:'text-primary',handler:'pageSalary.showEmployeeRecordDetail'},{icon:'fa-check',title:'Pay',class:'text-success',condition:r=>r.payment?.status==='pending',handler:'pageSalary.showPayModal'}]}) : ui.emptyState('No salary records','fa-file-invoice-dollar')}</div></div><div class="card mt-4"><div class="card-header"><h3>Employee debt</h3></div><div class="card-body">${debts.length ? ui.generateTable([{key:'title',label:'Debt'},{key:'originalAmount',label:'Initial debt',format:v=>ui.formatCurrency(v)},{key:'remainingAmount',label:'Remaining',format:v=>ui.formatCurrency(v)},{key:'monthlyDeduction',label:'Automatic deduction',format:v=>ui.formatCurrency(v)},{key:'status',label:'Status'}],debts,{}) : '<p class="text-muted">No company debt recorded.</p>'}</div></div>`;
    }
    closeEmployee() { this.selectedEmployee = null; this.employeeRecords = []; this.render(document.getElementById('page-content')); }
    showEmployeeRecordDetail(index) { this.showSalaryDetail(index); }
    showDebtModal(employeeId) { ui.showModal('Add employee debt', '<div class="form-group"><label>Title</label><input id="debt-title" required></div><div class="form-group"><label>Initial amount</label><input id="debt-amount" type="number" min="0.01"></div><div class="form-group"><label>Monthly deduction</label><input id="debt-monthly" type="number" min="0.01"></div><div class="form-group"><label>Reason</label><textarea id="debt-reason"></textarea></div>', `<button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button><button class="btn btn-danger" onclick="pageSalary.addDebt('${employeeId}')">Save debt</button>`); }
    async addDebt(employeeId) { try { await salaryApi.addDebt(employeeId,{title:document.getElementById('debt-title').value,amount:Number(document.getElementById('debt-amount').value),monthlyDeduction:Number(document.getElementById('debt-monthly').value),reason:document.getElementById('debt-reason').value});ui.closeModal();ui.showToast('success','Saved','Debt will be deducted automatically from generated salary');await this.openEmployee(employeeId); } catch(err){ui.showToast('error','Could not save debt',err.message);} }

    showBonusModal(id) {
        ui.showModal('Add Bonus', `<div class="form-group"><label>Amount</label><input type="number" id="bonus-amount" min="0.01" step="0.01"></div><div class="form-group"><label>Reason</label><textarea id="bonus-reason" required></textarea></div>`, `<button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button><button class="btn btn-primary" onclick="pageSalary.addBonus('${id}')">Submit</button>`);
    }
    async addBonus(id) {
        try { await salaryApi.addBonus(id,{amount:Number(document.getElementById('bonus-amount').value),reason:document.getElementById('bonus-reason').value});ui.closeModal();ui.showToast('success','Saved',auth.user.role==='employer'?'Bonus added':'Bonus sent to employer for approval');await this.loadSalaries(); }
        catch(err){ui.showToast('error','Could not add bonus',err.message);}
    }
    async decideBonus(id,approved) {
        try { await salaryApi.approveBonus(id,{approved});ui.showToast('success',approved?'Approved':'Rejected','Bonus decision saved');ui.closeModal();await this.loadSalaries(); }
        catch(err){ui.showToast('error','Decision failed',err.message);}
    }
    showDeductionModal(id) {
        ui.showModal('Add Salary Deduction',`<div class="form-group"><label>Type</label><select id="deduction-type"><option value="absence">Absence</option><option value="late">Late</option><option value="advance">Advance</option><option value="loan">Loan</option><option value="tax">Tax</option><option value="pension">Pension</option><option value="insurance">Insurance</option><option value="other">Other</option></select></div><div class="form-group"><label>Amount</label><input id="deduction-amount" type="number" min="0.01" step="0.01"></div><div class="form-group"><label>Reason</label><textarea id="deduction-description" required></textarea></div>`,`<button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button><button class="btn btn-warning" onclick="pageSalary.addDeduction('${id}')">Save Deduction</button>`);
    }
    async addDeduction(id) {
        try { await salaryApi.addDeduction(id,{type:document.getElementById('deduction-type').value,amount:Number(document.getElementById('deduction-amount').value),description:document.getElementById('deduction-description').value});ui.closeModal();ui.showToast('success','Saved','Salary recalculated');await this.loadSalaries(); }
        catch(err){ui.showToast('error','Could not save deduction',err.message);}
    }

    showPayModal(index) {
        const source = this.selectedEmployee ? this.employeeRecords : this.salaries;
        const s = source[index];
        if (!s) return;
        ui.showModal('Pay Salary', `
            <p>Pay ${ui.formatCurrency(s.netSalary)} to ${s.employee?.firstName}?</p>
            <button class="btn btn-success mt-3" onclick="pageSalary.doPay('${s._id || s.id}')">Confirm Payment</button>
        `);
    }

    async doPay(id) {
        try {
            await salaryApi.pay(id, { paymentMethod: 'bank_transfer' });
            ui.closeModal();
            ui.showToast('success', 'Paid', 'Salary marked as paid');
            this.loadSalaries();
        } catch (err) { ui.showToast('error', 'Error', err.message); }
    }

    showAdvanceModal() {
        ui.showModal('Request Advance', `
            <div class="form-group"><label>Amount</label><input type="number" id="adv-amt" min="1"></div>
            <div class="form-group"><label>Reason</label><textarea id="adv-reason"></textarea></div>
        `, `
            <button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button>
            <button class="btn btn-primary" onclick="pageSalary.doRequestAdvance()">Submit</button>`);
    }

    async doRequestAdvance() {
        try {
            await salaryApi.requestAdvance({
                amount: parseFloat(document.getElementById('adv-amt').value),
                reason: document.getElementById('adv-reason').value
            });
            ui.closeModal();
            ui.showToast('success', 'Submitted', 'Advance request submitted');
        } catch (err) { ui.showToast('error', 'Error', err.message); }
    }
}
const pageSalary = new SalaryPage();
// Inline table actions resolve page instances from window.
window.pageSalary = pageSalary;
