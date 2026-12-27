class WarehousesPage {
    constructor() { this.warehouses = []; this.branches = []; this.showDeleted = false; }

    async render(container) {
        this.inventoryLocked = await inventoryModeGuard.isLocked();
        const manager = auth.user?.role !== 'employer';
        container.innerHTML = `${inventoryModeGuard.notice(this.inventoryLocked)}
            <div class="card">
                <div class="card-header">
                    <h3><i class="fas fa-warehouse"></i> Warehouses</h3>
                    ${manager ? '' : `<div class="flex gap-2"><button class="btn btn-secondary" onclick="pageWarehouses.toggleDeleted()">${this.showDeleted ? 'Show active warehouses' : 'Deleted warehouses'}</button>${!this.showDeleted ? '<button class="btn btn-primary" onclick="pageWarehouses.showCreate()"><i class="fas fa-plus"></i> New Warehouse</button>' : ''}</div>`}
                </div>
                <div class="card-body"><div id="wh-table">${ui.loader()}</div></div>
            </div>
        `;
        await Promise.all([this.loadBranches(), this.load()]);
    }

    async loadBranches() {
        try {
            const res = await branchesApi.list();
            this.branches = res.branches?.filter(b => b.isActive) || [];
        } catch { this.branches = []; }
    }

    async load() {
        try {
            const res = await warehousesApi.list(this.showDeleted ? { isDeleted: true } : {});
            this.warehouses = res.warehouses || [];
            this.renderTable();
        } catch (err) {
            document.getElementById('wh-table').innerHTML = ui.errorState(err.message);
        }
    }

    renderTable() {
        const c = document.getElementById('wh-table');
        if (!this.warehouses.length) { c.innerHTML = ui.emptyState('No warehouses', 'fa-warehouse'); return; }
        const headers = [
            { key: 'name', label: 'Name' },
            { key: 'code', label: 'Code' },
            { key: 'branch', label: 'Branch', format: v => v?.name || '-' },
            { key: 'manager', label: 'Person in charge', format: v => v ? `${utils.escapeHtml(v.firstName || '')} ${utils.escapeHtml(v.lastName || '')}` : '<span class="text-muted">Not assigned</span>' },
            { key: 'isDefault', label: 'Default', format: v => v ? '<span class="status-badge completed">Yes</span>' : '-' },
            { key: 'isActive', label: 'Status', format: v => v ? '<span class="status-badge completed">Active</span>' : '<span class="status-badge rejected">Inactive</span>' }
        ];
        const actions = auth.user?.role === 'employer' && this.showDeleted ? [{ icon: 'fa-rotate-left', title: 'Request restore', class: 'text-primary', handler: 'pageWarehouses.requestRestore' }] : [{ icon: 'fa-user-plus', title: 'Assign person in charge', class: 'text-info', handler: 'pageWarehouses.assignEmployee' }];
        if (auth.user?.role === 'employer' && !this.showDeleted) actions.unshift({ icon: 'fa-edit', title: 'Edit', class: 'text-primary', handler: 'pageWarehouses.showEdit' }, { icon: 'fa-trash', title: 'Deactivate', class: 'text-danger', condition: r => r.isActive, handler: 'pageWarehouses.confirmDeactivate' }, { icon: 'fa-trash-can', title: 'Request deletion', class: 'text-danger', condition: r => !r.isDeleted, handler: 'pageWarehouses.requestDelete' }, { icon: 'fa-rotate-left', title: 'Reactivate', class: 'text-primary', condition: r => !r.isActive && !r.isDeleted, handler: 'pageWarehouses.reactivate' });
        c.innerHTML = inventoryModeGuard.wrap(ui.generateTable(headers, this.warehouses, { actions }), this.inventoryLocked);
    }

    async toggleDeleted() { this.showDeleted = !this.showDeleted; await this.load(); }
    async requestDelete(index) { const warehouse=this.warehouses[index]; if(!warehouse)return; const reason=prompt(`Why are you requesting deletion of "${warehouse.name}"?`); if(!reason?.trim()||reason.trim().length<5)return; try { const result=await warehousesApi.requestDelete(warehouse._id,reason.trim()); ui.showToast('success','Deletion requested',result.message||'Super Admin approval requested.'); await this.load(); } catch(error){ui.showToast('error','Deletion request failed',error.message);} }
    async requestRestore(index) { const warehouse=this.warehouses[index]; if(!warehouse)return; const reason=prompt(`Why should "${warehouse.name}" be restored?`); if(!reason?.trim()||reason.trim().length<5)return; try { const result=await warehousesApi.requestRestore(warehouse._id,reason.trim()); ui.showToast('success','Restore requested',result.message||'Super Admin approval requested.'); } catch(error){ui.showToast('error','Restore request failed',error.message);} }
    async reactivate(index) { const warehouse=this.warehouses[index]; if(!warehouse)return; try { await warehousesApi.reactivate(warehouse._id); ui.showToast('success','Warehouse reactivated','Warehouse is active again.'); await this.load(); } catch(error){ui.showToast('error','Reactivation failed',error.message);} }

    showCreate() {
        if (!this.branches.length) {
            ui.showToast('warning', 'No branches', 'Create a branch first');
            return;
        }
        const content = `
            <form id="wh-form">
                <div class="grid-2 gap-3">
                    <div class="form-group"><label>Name *</label><input type="text" id="wh-name" required></div>
                    <div class="form-group"><label>Code <span class="text-muted">(automatic)</span></label><input type="text" id="wh-code" placeholder="Generated from name; editable"></div>
                </div>
                <div class="form-group">
                    <label>Branch *</label>
                    <select id="wh-branch" required>
                        ${this.branches.map(b => `<option value="${b._id}">${b.name} (${b.code})</option>`).join('')}
                    </select>
                </div>
                <div class="form-group"><label>City</label><input type="text" id="wh-city"></div>
                <div class="form-group">
                    <label><input type="checkbox" id="wh-default"> Set as default warehouse for this branch</label>
                </div>
            </form>
        `;
        const footer = `
            <button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button>
            <button class="btn btn-primary" onclick="pageWarehouses.save()"><i class="fas fa-save"></i> Create</button>
        `;
        ui.showModal('New Warehouse', content, footer);
        this.editingId = null;
    }

    showEdit(index) {
        const w = this.warehouses[index];
        if (!w) return;
        this.editingId = w._id;
        const content = `
            <form id="wh-form">
                <div class="grid-2 gap-3">
                    <div class="form-group"><label>Name *</label><input type="text" id="wh-name" value="${w.name}" required></div>
                    <div class="form-group"><label>Code</label><input type="text" id="wh-code" value="${w.code}"></div>
                </div>
                <div class="form-group">
                    <label>Branch</label>
                    <input type="text" value="${w.branch?.name || '-'}" readonly>
                </div>
                <div class="form-group">
                    <label><input type="checkbox" id="wh-default" ${w.isDefault ? 'checked' : ''}> Default warehouse</label>
                </div>
            </form>
        `;
        const footer = `
            <button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button>
            <button class="btn btn-primary" onclick="pageWarehouses.save()"><i class="fas fa-save"></i> Save</button>
        `;
        ui.showModal('Edit Warehouse', content, footer);
    }

    async save() {
        const data = {
            name: document.getElementById('wh-name').value,
            code: document.getElementById('wh-code').value.toUpperCase(),
            isDefault: document.getElementById('wh-default').checked
        };
        if (!this.editingId) {
            data.branchId = document.getElementById('wh-branch').value;
            data.address = { city: document.getElementById('wh-city').value };
        }
        try {
            if (this.editingId) await warehousesApi.update(this.editingId, data);
            else await warehousesApi.create(data);
            ui.closeModal();
            ui.showToast('success', 'Saved', 'Warehouse saved');
            this.load();
        } catch (err) {
            ui.showToast('error', 'Error', err.message);
        }
    }

    async assignEmployee(index) {
        const warehouse = this.warehouses[index];
        if (!warehouse) return;
        try {
            const users = (await usersApi.list({ limit: 200 })).users.filter(u => u.role === 'employee' && u.isActive && (u.activeRoles || []).some(role => ['manager', 'stock', 'main_stock'].includes(role)) && String(u.branch?._id || u.branch) === String(warehouse.branch?._id || warehouse.branch));
            if (!users.length) return ui.showToast('info', 'No eligible employees', 'Employees must first be assigned to this warehouse’s branch.');
            ui.showModal(`Assign person in charge to ${utils.escapeHtml(warehouse.name)}`, `<div class="form-group"><label>Manager / Main Stock / Stock person responsible</label><select id="warehouse-assignee">${users.map(u => `<option value="${u._id || u.id}">${utils.escapeHtml(`${u.firstName} ${u.lastName}`)} — ${utils.escapeHtml((u.activeRoles || []).join(', '))}</option>`).join('')}</select></div>`, `<button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button><button class="btn btn-primary" onclick="pageWarehouses.doAssignEmployee('${warehouse._id}')">Assign</button>`);
        } catch (err) { ui.showToast('error', 'Could not load employees', err.message); }
    }

    async doAssignEmployee(warehouseId) {
        try {
            const employeeId = document.getElementById('warehouse-assignee').value;
            const result = await warehousesApi.assignManager(warehouseId, employeeId);
            ui.closeModal(); ui.showToast(result.pendingApproval ? 'info' : 'success', result.pendingApproval ? 'Approval requested' : 'Assigned', result.message || 'Warehouse assignment saved.'); await this.load();
        } catch (err) { ui.showToast('error', 'Assignment failed', err.message); }
    }

    confirmDeactivate(index) {
        const w = this.warehouses[index];
        if (!w) return;
        const reason = window.prompt(`Why are you deactivating "${w.name}"?`);
        if (!reason || reason.trim().length < 5) return ui.showToast('warning', 'Reason required', 'Enter at least 5 characters.');
        ui.confirm('Deactivate Warehouse', `Temporarily deactivate "${w.name}"?`, async () => {
            try {
                await warehousesApi.deactivate(w._id, reason.trim());
                ui.showToast('success', 'Deactivated', 'The warehouse is temporarily inactive.');
                this.load();
            } catch (err) {
                ui.showToast('error', 'Error', err.message);
            }
        });
    }
}

const pageWarehouses = new WarehousesPage();
