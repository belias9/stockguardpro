class BranchDetailPage {
    constructor() { this.branches = []; this.currentBranch = null; this.currentWarehouse = null; this.showDeleted = false; }

    async render(container) {
        if (auth.selectedBranch) {
            this.currentBranch = { _id: auth.selectedBranch.id, name: auth.selectedBranch.name, code: auth.selectedBranch.code };
            this.currentWarehouse = null;
            return this.renderBranchDetail(container, true);
        }
        if (this.currentWarehouse) return this.renderWarehouseDetail(container);
        if (this.currentBranch) return this.renderBranchDetail(container);
        return this.renderBranches(container);
    }

    async renderBranches(container) {
        container.innerHTML = `<div class="card mb-4"><div class="card-header"><h3><i class="fas fa-code-branch"></i> Branches & Warehouses</h3>${auth.user?.role === 'employer' ? `<div class="flex gap-2"><button class="btn btn-secondary" onclick="pageBranchDetail.toggleDeleted()">${this.showDeleted ? 'Show active locations' : 'Deleted locations'}</button>${!this.showDeleted ? '<button class="btn btn-primary" onclick="pageBranchDetail.showAddBranch()"><i class="fas fa-plus"></i> Add Branch</button>' : ''}</div>` : ''}</div><div class="card-body"><div id="br-list">${ui.loader()}</div></div></div>`;
        await this.loadBranches();
    }

    async loadBranches() {
        try {
            const res = await branchesApi.list(this.showDeleted ? { isDeleted: true } : {});
            this.branches = res.branches || [];
            const container = document.getElementById('br-list');
            if (!this.branches.length) { container.innerHTML = ui.emptyState('No branches', 'fa-code-branch'); return; }
            container.innerHTML = this.branches.map(branch => `<div class="p-3 mb-2 rounded flex justify-between items-center" style="background:var(--bg-primary)" ><div><p class="font-semibold">${utils.escapeHtml(branch.name)} <span class="text-xs text-muted">(${utils.escapeHtml(branch.code || '')})</span> ${branch.isDeleted ? '<span class="badge">Deleted · awaiting removal</span>' : branch.isActive ? '' : '<span class="badge">Inactive</span>'}</p><p class="text-xs text-muted">${utils.escapeHtml(branch.type || '')} · ${utils.escapeHtml(branch.address?.city || '')} · Manager: ${branch.manager ? utils.escapeHtml(`${branch.manager.firstName || ''} ${branch.manager.lastName || ''}`) : 'Not assigned'}</p></div><div class="flex items-center gap-2">${auth.user?.role === 'employer' ? branch.isDeleted ? `<button class="btn btn-secondary btn-sm" onclick="pageBranchDetail.requestBranchRestore('${branch._id}')">Request restore</button>` : branch.isActive ? `<button class="btn btn-secondary btn-sm" onclick="pageBranchDetail.openBranch('${branch._id}')">Open</button><button class="btn btn-secondary btn-sm" onclick="pageBranchDetail.deactivateBranch('${branch._id}')">Deactivate</button><button class="btn btn-danger btn-sm" onclick="pageBranchDetail.deleteBranch('${branch._id}')">Request deletion</button>` : `<button class="btn btn-secondary btn-sm" onclick="pageBranchDetail.reactivateBranch('${branch._id}')">Reactivate</button>` : ''}</div></div>`).join('');
        } catch (err) { document.getElementById('br-list').innerHTML = ui.errorState(err.message); }
    }

    async openBranch(id) { const branch = this.branches.find(item => String(item._id) === String(id)); if (!branch) return; this.currentBranch = branch; this.currentWarehouse = null; await this.render(document.getElementById('page-content')); }
    async toggleDeleted() { this.showDeleted = !this.showDeleted; this.currentBranch = null; this.currentWarehouse = null; await this.render(document.getElementById('page-content')); }
    async requestBranchRestore(id) { const reason = prompt('Why should this branch be restored?'); if (!reason?.trim() || reason.trim().length < 5) return; try { const result = await branchesApi.requestRestore(id, reason.trim()); ui.showToast('success', 'Restore requested', result.message || 'Super Admin approval requested.'); } catch (error) { ui.showToast('error', 'Restore request failed', error.message); } }
    async deleteBranch(id) { const reason = prompt('Why are you requesting deletion of this branch?'); if (!reason?.trim() || reason.trim().length < 5) return; try { const result = await branchesApi.requestDelete(id, reason.trim()); ui.showToast('success', 'Deletion requested', result.message || 'Super Admin approval requested.'); await this.loadBranches(); } catch (error) { ui.showToast('error', 'Deletion request failed', error.message); } }
    async deactivateBranch(id) { const reason = prompt('Why are you deactivating this branch?'); if (!reason?.trim() || reason.trim().length < 5) return; try { await branchesApi.deactivate(id, reason.trim()); ui.showToast('success', 'Branch deactivated', 'The branch can be reactivated from this page.'); await this.loadBranches(); } catch (error) { ui.showToast('error', 'Deactivation failed', error.message); } }
    async reactivateBranch(id) { try { await branchesApi.reactivate(id); ui.showToast('success', 'Branch reactivated', 'Its branch-managed warehouses have also been restored.'); await this.loadBranches(); } catch (error) { ui.showToast('error', 'Reactivation failed', error.message); } }

    async renderBranchDetail(container, selected = false) {
        const branch = this.currentBranch;
        container.innerHTML = `<div class="card mb-4"><div class="card-header"><button class="btn btn-secondary btn-sm ${selected ? 'hidden' : ''}" onclick="pageBranchDetail.backToBranches()"><i class="fas fa-arrow-left"></i> Back</button><h3><i class="fas fa-${selected ? 'warehouse' : 'building'}"></i> ${selected ? 'Warehouses' : utils.escapeHtml(branch.name)}</h3>${!selected && auth.user?.role === 'employer' ? '<button class="btn btn-primary" onclick="pageBranchDetail.showAddWarehouse()"><i class="fas fa-plus"></i> Add Warehouse</button>' : ''}</div><div class="card-body"><p class="text-sm mb-3"><strong>${selected ? 'Branch' : 'Type'}:</strong> ${selected ? utils.escapeHtml(branch.name) : utils.escapeHtml(branch.type || '')} ${!selected && branch.address?.city ? `· <strong>City:</strong> ${utils.escapeHtml(branch.address.city)}` : ''}${!selected ? ` · <strong>Person in charge:</strong> ${branch.manager ? utils.escapeHtml(`${branch.manager.firstName || ''} ${branch.manager.lastName || ''}`) : 'Not assigned'}` : ''}</p>${!selected && auth.user?.role === 'employer' ? `<button class="btn btn-secondary btn-sm mb-3" onclick="pageBranchDetail.assignBranchManager('${branch._id}')">${branch.manager ? 'Change person in charge' : 'Assign person in charge'}</button>` : ''}<h4 class="mb-2">Warehouses</h4><div id="wh-list">${ui.loader()}</div></div></div>`;
        await this.loadWarehouses();
        if (!selected && auth.user?.role === 'employer') {
            const header = container.querySelector('.card-header');
            if (header && !header.querySelector('[data-edit-branch]')) header.insertAdjacentHTML('afterbegin', `<button class="btn btn-secondary btn-sm" data-edit-branch onclick="pageBranchDetail.showEditBranch('${branch._id}')">Edit branch</button>`);
        }
    }

    async loadWarehouses() {
        try {
            const result = await warehousesApi.list({ branchId: this.currentBranch._id });
            const list = result.warehouses || [];
            const container = document.getElementById('wh-list');
            if (!list.length) { container.innerHTML = ui.emptyState('No warehouses', 'fa-warehouse'); return; }
            container.innerHTML = list.map(warehouse => { const central = warehouse.isCentral; const managerCanAssign = auth.user?.role === 'employer' || (auth.user?.activeRoles?.includes('manager') && String(warehouse.branch?._id || warehouse.branch) === String(this.currentBranch._id)); return `<div class="p-3 mb-2 rounded flex justify-between items-center" style="background:var(--bg-primary);cursor:pointer" onclick="pageBranchDetail.openWarehouse('${warehouse._id}')"><div><p class="font-semibold">${utils.escapeHtml(warehouse.name)} <span class="text-xs text-muted">(${utils.escapeHtml(warehouse.code || '')})</span>${central ? ' <span class="badge">Central · shared</span>' : ''}</p><p class="text-xs text-muted">Person in charge: ${warehouse.manager ? utils.escapeHtml(`${warehouse.manager.firstName || ''} ${warehouse.manager.lastName || ''}`) : 'Not assigned'} · ${warehouse.isDefault ? 'Default' : ''}</p></div><div class="flex items-center gap-2">${managerCanAssign ? `<button class="btn btn-secondary btn-sm" onclick="event.stopPropagation();pageBranchDetail.assignWarehouseManager('${warehouse._id}')">${warehouse.manager ? 'Change person in charge' : 'Assign person in charge'}</button>` : ''}<i class="fas fa-chevron-right text-muted"></i></div></div>`; }).join('');
        } catch (err) { document.getElementById('wh-list').innerHTML = ui.errorState(err.message); }
    }

    async assignBranchManager(branchId) {
        try {
            const branch = this.branches.find(item => String(item._id) === String(branchId)) || this.currentBranch;
            const result = await usersApi.list({ limit: 200 });
            const managers = (result.users || []).filter(user => user.role === 'employee' && user.isActive && (user.activeRoles || []).includes('manager'));
            if (!managers.length) return ui.showToast('info', 'No eligible managers', 'Assign the Manager function to an active employee first.');
            ui.showModal(`Assign person in charge · ${utils.escapeHtml(branch.name)}`, `<div class="form-group"><label>Branch manager</label><select id="branch-detail-manager">${managers.map(user => `<option value="${user._id}" ${(branch.manager?._id || branch.manager) === user._id ? 'selected' : ''}>${utils.escapeHtml(`${user.firstName} ${user.lastName}`)} · ${utils.escapeHtml(user.employeeId || '')}</option>`).join('')}</select></div>`, `<button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button><button class="btn btn-primary" onclick="pageBranchDetail.saveBranchManager('${branchId}')">Assign</button>`);
        } catch (err) { ui.showToast('error', 'Could not load managers', err.message); }
    }

    async saveBranchManager(branchId) {
        try {
            await branchesApi.assignManager(branchId, document.getElementById('branch-detail-manager').value);
            ui.closeModal(); ui.showToast('success', 'Branch responsibility saved', 'The selected manager is now responsible for this branch.');
            this.currentBranch = null; this.currentWarehouse = null; await this.render(document.getElementById('page-content'));
        } catch (err) { ui.showToast('error', 'Assignment failed', err.message); }
    }

    async assignWarehouseManager(warehouseId) {
        try {
            const result = await warehousesApi.assignmentCandidates(warehouseId);
            const users = result.users || [];
            if (!users.length) return ui.showToast('info', 'No eligible employees', 'Assign Manager, Stock, or Main Stock access to an active employee in this branch.');
            const warehouse = (await warehousesApi.list({ branchId: this.currentBranch._id })).warehouses?.find(item => String(item._id) === String(warehouseId));
            if (!warehouse) return ui.showToast('error', 'Warehouse unavailable', 'Refresh the branch and try again.');
            ui.showModal(`Assign person in charge · ${utils.escapeHtml(warehouse.name)}`, `<div class="form-group"><label>Manager / Main Stock / Stock person</label><select id="branch-detail-warehouse-manager">${users.map(user => `<option value="${user._id}" ${(warehouse.manager?._id || warehouse.manager) === user._id ? 'selected' : ''}>${utils.escapeHtml(`${user.firstName} ${user.lastName}`)} · ${utils.escapeHtml((user.activeRoles || []).join(', '))}</option>`).join('')}</select></div>`, `<button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button><button class="btn btn-primary" onclick="pageBranchDetail.saveWarehouseManager('${warehouseId}')">Assign</button>`);
        } catch (err) { ui.showToast('error', 'Could not load employees', err.message); }
    }

    async saveWarehouseManager(warehouseId) {
        try {
            const result = await warehousesApi.assignManager(warehouseId, document.getElementById('branch-detail-warehouse-manager').value);
            ui.closeModal();
            if (result.pendingApproval) ui.showToast('info', 'Approval requested', result.message || 'The employer must approve this assignment.');
            else ui.showToast('success', 'Warehouse responsibility saved', 'The selected employee is now responsible for this warehouse.');
            if (this.currentWarehouse) {
                const warehouses = await warehousesApi.list({ branchId: this.currentBranch._id });
                this.currentWarehouse = (warehouses.warehouses || []).find(item => String(item._id) === String(warehouseId)) || null;
                await this.render(document.getElementById('page-content'));
            } else await this.loadWarehouses();
        } catch (err) { ui.showToast('error', 'Assignment failed', err.message); }
    }

    async openWarehouse(id) { const result = await warehousesApi.list({ branchId: this.currentBranch._id }); this.currentWarehouse = (result.warehouses || []).find(item => String(item._id) === String(id)); if (this.currentWarehouse) await this.render(document.getElementById('page-content')); }
    backToBranches() { this.currentBranch = null; this.currentWarehouse = null; this.render(document.getElementById('page-content')); }
    backToBranch() { this.currentWarehouse = null; this.render(document.getElementById('page-content')); }

    async renderWarehouseDetail(container) {
        const warehouse = this.currentWarehouse;
        const managerCanAssign = auth.user?.role === 'employer' || (auth.user?.activeRoles?.includes('manager') && String(warehouse.branch?._id || warehouse.branch) === String(this.currentBranch._id));
        container.innerHTML = `<div class="card mb-4"><div class="card-header"><button class="btn btn-secondary btn-sm" onclick="pageBranchDetail.backToBranch()"><i class="fas fa-arrow-left"></i> Back</button><h3><i class="fas fa-warehouse"></i> ${utils.escapeHtml(warehouse.name)}${warehouse.isCentral ? ' · Central shared warehouse' : ''}</h3></div><div class="card-body"><p class="text-sm mb-3"><strong>Code:</strong> ${utils.escapeHtml(warehouse.code || '')} · <strong>Person in charge:</strong> ${warehouse.manager ? utils.escapeHtml(`${warehouse.manager.firstName || ''} ${warehouse.manager.lastName || ''}`) : 'Not assigned'}</p>${managerCanAssign ? `<button class="btn btn-secondary btn-sm mb-3" onclick="pageBranchDetail.assignWarehouseManager('${warehouse._id}')">Change person in charge</button>` : ''}<h4 class="mb-2">Inventory</h4><div id="wh-inventory">${ui.loader()}</div></div></div>`;
        await this.loadInventory();
        const inventoryHeading = document.querySelector('#wh-inventory')?.previousElementSibling;
        if (inventoryHeading && !document.getElementById('warehouse-export-actions')) {
            const actions = document.createElement('div');
            actions.id = 'warehouse-export-actions';
            actions.className = 'flex gap-2 mb-3';
            actions.innerHTML = '<button class="btn btn-secondary btn-sm" onclick="pageBranchDetail.exportWarehouse(\'csv\')"><i class="fas fa-file-csv"></i> Export CSV</button><button class="btn btn-secondary btn-sm" onclick="pageBranchDetail.exportWarehouse(\'pdf\')"><i class="fas fa-file-pdf"></i> Export PDF</button>';
            inventoryHeading.before(actions);
        }
    }

    async loadInventory() { try { const locked = await inventoryModeGuard.isLocked(); const result = await inventoryApi.list({ warehouseId: this.currentWarehouse._id, limit: 500 }); const items = result.items || []; const container = document.getElementById('wh-inventory'); container.innerHTML = `${inventoryModeGuard.notice(locked)}${items.length ? inventoryModeGuard.wrap(ui.generateTable([{ key: 'itemCode', label: 'Code' }, { key: 'name', label: 'Name' }, { key: 'quantity', label: 'Qty', format: (value, row) => `${value} ${row.unit || ''}` }, { key: 'sellingPrice', label: 'Price', format: value => ui.formatCurrency(value) }], items, {}), locked) : ui.emptyState('No items', 'fa-box-open')}`; } catch (err) { document.getElementById('wh-inventory').innerHTML = ui.errorState(err.message); } }

    async exportWarehouse(format) { try { const headers = { Authorization: `Bearer ${auth.token}` }; if (auth.selectedBranch) headers['X-Branch-Id'] = auth.selectedBranch.id; const query = new URLSearchParams({ warehouseId: this.currentWarehouse._id }); const response = await fetch(`${CONFIG.API_BASE_URL}/inventory/export.${format}?${query}`, { headers, credentials: 'include' }); if (!response.ok) { const data = await response.json().catch(() => ({})); throw new Error(data.error || 'Export failed'); } const blob = await response.blob(); const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = `${(this.currentWarehouse.name || 'warehouse').replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-inventory-${new Date().toISOString().slice(0, 10)}.${format}`; link.click(); URL.revokeObjectURL(url); } catch (err) { ui.showToast('error', 'Export failed', err.message); } }

    showEditBranch(id) { const branch = this.branches.find(item => String(item._id) === String(id)) || this.currentBranch; if (!branch) return; const content = `<div class="grid-2 gap-3"><div class="form-group"><label>Name *</label><input id="bd-edit-name" value="${utils.escapeHtml(branch.name || '')}" required></div><div class="form-group"><label>Code</label><input id="bd-edit-code" value="${utils.escapeHtml(branch.code || '')}"></div><div class="form-group"><label>Type</label><select id="bd-edit-type">${['store','warehouse','office','mixed'].map(t => `<option value="${t}" ${branch.type === t ? 'selected' : ''}>${t}</option>`).join('')}</select></div><div class="form-group"><label>City</label><input id="bd-edit-city" value="${utils.escapeHtml(branch.address?.city || '')}"></div><div class="form-group"><label>Street</label><input id="bd-edit-street" value="${utils.escapeHtml(branch.address?.street || '')}"></div></div>`; ui.showModal('Edit Branch', content, `<button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button><button class="btn btn-primary" onclick="pageBranchDetail.saveEditBranch('${branch._id}')">Save</button>`); }
    async saveEditBranch(id) { try { await branchesApi.update(id, { name: document.getElementById('bd-edit-name').value.trim(), code: document.getElementById('bd-edit-code').value.trim().toUpperCase(), type: document.getElementById('bd-edit-type').value, address: { ...(this.currentBranch?.address || {}), city: document.getElementById('bd-edit-city').value.trim(), street: document.getElementById('bd-edit-street').value.trim() } }); ui.closeModal(); ui.showToast('success', 'Branch updated', 'Name and location saved.'); const result = await branchesApi.get(id); this.currentBranch = result.branch; await this.render(document.getElementById('page-content')); } catch (err) { ui.showToast('error', 'Could not update branch', err.message); } }
    showAddBranch() { const content = `<div class="grid-2 gap-3"><div class="form-group"><label>Name *</label><input id="bd-name" required></div><div class="form-group"><label>Code</label><input id="bd-code" placeholder="Auto-generated"></div><div class="form-group"><label>Type</label><select id="bd-type"><option value="store">Store</option><option value="warehouse">Warehouse</option><option value="mixed">Store + Warehouse</option></select></div><div class="form-group"><label>City</label><input id="bd-city"></div></div>`; ui.showModal('Add Branch', content, `<button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button><button class="btn btn-primary" onclick="pageBranchDetail.createBranch()">Create</button>`); }
    async createBranch() { try { await branchesApi.create({ name: document.getElementById('bd-name').value, code: document.getElementById('bd-code').value, type: document.getElementById('bd-type').value, address: { city: document.getElementById('bd-city').value } }); ui.closeModal(); ui.showToast('success', 'Created', 'Branch created'); await this.loadBranches(); } catch (err) { ui.showToast('error', 'Could not create branch', err.message); } }
    showAddWarehouse() {
        const otherBranches = this.branches.filter(branch => String(branch._id) !== String(this.currentBranch._id));
        const centralControl = otherBranches.length ? `<label class="block mt-3"><input type="checkbox" id="bd-wh-central" onchange="pageBranchDetail.toggleCentralFields()"> Shared central warehouse</label><div id="bd-wh-served-branches" class="mt-2" hidden><p class="text-sm text-secondary">Choose the branches this warehouse supplies. Stock remains recorded once at this central location.</p>${otherBranches.map(branch => `<label class="block text-sm"><input type="checkbox" class="bd-wh-served-branch" value="${branch._id}"> ${utils.escapeHtml(branch.name)} (${utils.escapeHtml(branch.code || '')})</label>`).join('')}</div>` : '';
        const content = `<div class="grid-2 gap-3"><div class="form-group"><label>Name *</label><input id="bd-wh-name" required></div><div class="form-group"><label>Code</label><input id="bd-wh-code" placeholder="Auto-generated"></div></div><label><input type="checkbox" id="bd-wh-default"> Default warehouse for ${utils.escapeHtml(this.currentBranch.name)}</label>${centralControl}`;
        ui.showModal('Add Warehouse', content, `<button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button><button class="btn btn-primary" onclick="pageBranchDetail.createWarehouse()">Create</button>`);
    }
    toggleCentralFields() { const box = document.getElementById('bd-wh-served-branches'); if (box) box.hidden = !document.getElementById('bd-wh-central').checked; }
    async createWarehouse() { try { const isCentral = document.getElementById('bd-wh-central')?.checked || false; const servedBranchIds = isCentral ? [...document.querySelectorAll('.bd-wh-served-branch:checked')].map(input => input.value) : []; await warehousesApi.create({ name: document.getElementById('bd-wh-name').value, code: document.getElementById('bd-wh-code').value, branchId: this.currentBranch._id, isDefault: document.getElementById('bd-wh-default').checked, isCentral, servedBranchIds }); ui.closeModal(); ui.showToast('success', 'Created', isCentral ? 'Shared central warehouse created.' : 'Warehouse created'); await this.loadWarehouses(); } catch (err) { ui.showToast('error', 'Could not create warehouse', err.message); } }
}

const pageBranchDetail = new BranchDetailPage();
