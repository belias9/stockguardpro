class SettingsPage {
    constructor() { this.customization = null; }

    async render(container) {
        if (auth.user?.role !== 'employer') return this.renderEmployee(container);
        container.innerHTML = ui.loader();
        try {
            const [res, profile, subscription, branchResult, warehouseResult, inactiveBranchResult, inactiveWarehouseResult, deletedBranchResult, deletedWarehouseResult, securityResult] = await Promise.all([settingsApi.get(), api.get('/company/profile'), subscriptionApi.current().catch(() => ({ subscription: null })), branchesApi.list({ isActive: true, isDeleted: false }).catch(() => ({ branches: [] })), warehousesApi.list({ isActive: true, isDeleted: false, allBranches: true }).catch(() => ({ warehouses: [] })), branchesApi.list({ isActive: false, isDeleted: false }).catch(() => ({ branches: [] })), warehousesApi.list({ isActive: false, isDeleted: false, allBranches: true }).catch(() => ({ warehouses: [] })), branchesApi.list({ isDeleted: true }).catch(() => ({ branches: [] })), warehousesApi.list({ isDeleted: true, allBranches: true }).catch(() => ({ warehouses: [] })), api.get('/company/report-accounting-security').catch(() => ({ security: { enabled: false, scope: 'both', passwordSet: false } }))]);
            this.customization = res.customization;
            this.companyProfile = profile.company;
            this.reportAccountingSecurity = securityResult.security || { enabled: false, scope: 'both', passwordSet: false };
            this.subscription = subscription.subscription;
            this.branches = (branchResult.branches || []).filter(branch => branch.isActive);
            this.warehouses = (warehouseResult.warehouses || []).filter(warehouse => warehouse.isActive);
            this.inactiveBranches = inactiveBranchResult.branches || [];
            this.inactiveWarehouses = inactiveWarehouseResult.warehouses || [];
            this.deletedBranches = deletedBranchResult.branches || [];
            this.deletedWarehouses = deletedWarehouseResult.warehouses || [];
            this.activationRequests = [];
            if (this.subscription?.plan?.features?.includes('local_server')) {
                try { this.activationRequests = (await api.get('/company/local-server-activation')).requests || []; } catch { this.activationRequests = []; }
            }
            this.build(container);
        } catch (err) {
            container.innerHTML = ui.errorState(err.message);
        }
    }

    renderEmployee(container) {
        container.innerHTML = `<div class="card"><div class="card-header"><h3><i class="fas fa-user-cog"></i> My Account Settings</h3></div><div class="card-body">
          <p class="mb-3"><strong>${auth.user.firstName} ${auth.user.lastName}</strong> · ${auth.user.email}</p>
          <h4>Change Password</h4><div class="form-group"><label>Current password</label><input type="password" id="cp-current" autocomplete="current-password"></div>
          <div class="form-group"><label>New password</label><input type="password" id="cp-new" minlength="8" autocomplete="new-password"></div>
          <div class="form-group"><label>Confirm new password</label><input type="password" id="cp-confirm" minlength="8" autocomplete="new-password"></div>
          <h4>Personal information</h4><div class="grid-2 gap-3"><div class="form-group"><label>First name</label><input id="personal-first" value="${utils.escapeHtml(auth.user.firstName || '')}"></div><div class="form-group"><label>Last name</label><input id="personal-last" value="${utils.escapeHtml(auth.user.lastName || '')}"></div><div class="form-group"><label>Email</label><input id="personal-email" type="email" value="${utils.escapeHtml(auth.user.email || '')}"></div><div class="form-group"><label>Phone</label><input id="personal-phone" value="${utils.escapeHtml(auth.user.phone || '')}"></div></div><button class="btn btn-primary mb-4" onclick="pageSettings.savePersonalInfo()">Save personal information</button>
          <button class="btn btn-primary" onclick="pageSettings.changePassword()"><i class="fas fa-save"></i> Change Password</button></div></div>`;
    }

    async savePersonalInfo() {
        try { const result = await api.put('/auth/profile', { firstName: document.getElementById('personal-first').value, lastName: document.getElementById('personal-last').value, email: document.getElementById('personal-email').value, phone: document.getElementById('personal-phone').value }); auth.user = { ...auth.user, ...result.user }; localStorage.setItem(CONFIG.STORAGE_KEYS.USER, JSON.stringify(auth.user)); document.getElementById('sidebar-user-name').textContent = `${auth.user.firstName} ${auth.user.lastName}`; ui.showToast('success', 'Saved', 'Your personal information was updated.'); }
        catch (err) { ui.showToast('error', 'Could not update profile', err.message); }
    }

    async requestLocalServerActivation() {
        const serverName = document.getElementById('local-server-name')?.value.trim();
        const serverId = document.getElementById('local-server-id')?.value.trim();
        const branchIds = [...document.querySelectorAll('.local-server-branch:checked')].map(input => input.value);
        if (!serverName || !serverId || !branchIds.length) return ui.showToast('warning', 'Missing information', 'Enter a server name, server ID and at least one branch ID.');
        try { const result = await api.post('/company/local-server-activation/request', { serverName, serverId, branchIds }); ui.showToast('success', 'Request submitted', result.request?.status === 'pending' ? 'The platform Super Admin must approve this activation.' : 'Activation request saved.'); }
        catch (err) { ui.showToast('error', 'Activation request failed', err.message); }
    }

    async requestCompanyPasswordChange() {
        const currentPassword = document.getElementById('company-current-password')?.value || '';
        const newPassword = document.getElementById('company-new-password')?.value || '';
        if (newPassword.length < 8) return ui.showToast('warning', 'Validation', 'The new company password must be at least 8 characters.');
        try { const result = await api.post('/company/password-change-request', { currentPassword, newPassword }); ui.showToast('success', 'Request submitted', result.message); document.getElementById('company-current-password').value = ''; document.getElementById('company-new-password').value = ''; }
        catch (err) { ui.showToast('error', 'Password request failed', err.message); }
    }

    async saveReportAccountingSecurity() {
        const enabled = document.getElementById('ra-security-enabled')?.checked;
        const scope = document.getElementById('ra-security-scope')?.value || 'both';
        const password = document.getElementById('ra-security-password')?.value || '';
        if (enabled && !this.reportAccountingSecurity.passwordSet && password.length < 8) return ui.showToast('warning', 'Password required', 'Enter at least 8 characters for the section password.');
        try { const result = await api.put('/company/report-accounting-security', { enabled, scope, password }); this.reportAccountingSecurity = result.security; auth.sensitiveReauthToken = null; ui.showToast('success', 'Security saved', enabled ? 'The selected section(s) now require the separate section password.' : 'Section password protection is disabled.'); await this.render(document.getElementById('page-content')); }
        catch (err) { ui.showToast('error', 'Could not save security setting', err.message); }
    }

    async resetReportAccountingSecurity() {
        if (!confirm('Reset the Reports and Accounting section password and disable this protection?')) return;
        try { const result = await api.put('/company/report-accounting-security', { enabled: false, scope: 'both', reset: true }); this.reportAccountingSecurity = result.security; auth.sensitiveReauthToken = null; ui.showToast('success', 'Section password reset', 'Reports and Accounting no longer require the section password.'); await this.render(document.getElementById('page-content')); }
        catch (err) { ui.showToast('error', 'Could not reset section password', err.message); }
    }

    deactivateBranch(id) {
        const branch = (this.branches || []).find(item => String(item._id) === String(id));
        if (!branch) return;
        const reason = window.prompt(`Why are you deactivating "${branch.name}"?`);
        if (!reason || reason.trim().length < 5) return ui.showToast('warning', 'Reason required', 'Enter at least 5 characters.');
        ui.confirm('Deactivate Branch', `Temporarily deactivate "${branch.name}"?`, async () => {
            try {
                await branchesApi.deactivate(id, reason.trim());
                ui.showToast('success', 'Branch deactivated', 'The branch is temporarily inactive and can be reactivated later.');
                await this.render(document.getElementById('page-content'));
            } catch (err) { ui.showToast('error', 'Branch deactivation failed', err.message); }
        });
    }

    deactivateWarehouse(id) {
        const warehouse = (this.warehouses || []).find(item => String(item._id) === String(id));
        if (!warehouse) return;
        const reason = window.prompt(`Why are you deactivating "${warehouse.name}"?`);
        if (!reason || reason.trim().length < 5) return ui.showToast('warning', 'Reason required', 'Enter at least 5 characters.');
        ui.confirm('Deactivate Warehouse', `Temporarily deactivate "${warehouse.name}"?`, async () => {
            try {
                await warehousesApi.deactivate(id, reason.trim());
                ui.showToast('success', 'Warehouse deactivated', 'The warehouse is temporarily inactive and can be reactivated later.');
                await this.render(document.getElementById('page-content'));
            } catch (err) { ui.showToast('error', 'Warehouse deactivation failed', err.message); }
        });
    }

    async reactivateBranch(id) { const reason = window.prompt('Reason for reactivating this branch:'); if (!reason || reason.trim().length < 5) return ui.showToast('warning', 'Reason required', 'Enter at least 5 characters.'); try { await branchesApi.reactivate(id, reason.trim()); ui.showToast('success', 'Branch reactivated', 'Branch operations are active again.'); await this.render(document.getElementById('page-content')); } catch (err) { ui.showToast('error', 'Could not reactivate branch', err.message); } }
    async reactivateWarehouse(id) { const reason = window.prompt('Reason for reactivating this warehouse:'); if (!reason || reason.trim().length < 5) return ui.showToast('warning', 'Reason required', 'Enter at least 5 characters.'); try { await warehousesApi.reactivate(id, reason.trim()); ui.showToast('success', 'Warehouse reactivated', 'Warehouse operations are active again.'); await this.render(document.getElementById('page-content')); } catch (err) { ui.showToast('error', 'Could not reactivate warehouse', err.message); } }
    async requestDeleteBranch(id) { const reason = window.prompt('Why should this branch be permanently deleted? Super Admin approval is required.'); if (!reason || reason.trim().length < 5) return ui.showToast('warning', 'Reason required', 'Enter at least 5 characters.'); try { const result = await branchesApi.requestDelete(id, reason.trim()); ui.showToast('info', 'Deletion requested', result.message || 'Waiting for Super Admin approval.'); await this.render(document.getElementById('page-content')); } catch (err) { ui.showToast('error', 'Could not request deletion', err.message); } }
    async requestDeleteWarehouse(id) { const reason = window.prompt('Why should this warehouse be permanently deleted? Super Admin approval is required.'); if (!reason || reason.trim().length < 5) return ui.showToast('warning', 'Reason required', 'Enter at least 5 characters.'); try { const result = await warehousesApi.requestDelete(id, reason.trim()); ui.showToast('info', 'Deletion requested', result.message || 'Waiting for Super Admin approval.'); await this.render(document.getElementById('page-content')); } catch (err) { ui.showToast('error', 'Could not request deletion', err.message); } }
    async requestRestoreBranch(id) { const reason = window.prompt('Why should this deleted branch be restored?'); if (!reason || reason.trim().length < 5) return ui.showToast('warning', 'Reason required', 'Enter at least 5 characters.'); try { await branchesApi.requestRestore(id, reason.trim()); ui.showToast('info', 'Restore requested', 'Waiting for Super Admin approval.'); } catch (err) { ui.showToast('error', 'Could not request restoration', err.message); } }
    async requestRestoreWarehouse(id) { const reason = window.prompt('Why should this deleted warehouse be restored?'); if (!reason || reason.trim().length < 5) return ui.showToast('warning', 'Reason required', 'Enter at least 5 characters.'); try { await warehousesApi.requestRestore(id, reason.trim()); ui.showToast('info', 'Restore requested', 'Waiting for Super Admin approval.'); } catch (err) { ui.showToast('error', 'Could not request restoration', err.message); } }

    build(container) {
        const c = this.customization;
        const companySettings = this.companyProfile?.settings || {};
        const reportSections = [
            ['goodsBought', 'Goods bought and purchase records'], ['attendance', 'Attendance summary'],
            ['cashier', 'Branch sales and cashier totals (profit is hidden from managers)'], ['transfers', 'Transfers and withdrawals'],
            ['inventoryAlerts', 'Low and out of stock alerts'], ['faultyGoods', 'Outstanding goods / exceptions'], ['aiInsights', 'AI report insights']
        ];
        const managerSections = this.companyProfile?.settings?.endOfDayManagerSections || ['goodsBought','attendance','cashier','transfers','inventoryAlerts','faultyGoods'];
        container.innerHTML = `<style>.settings-tabs{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:18px}.settings-tabs button.active{background:var(--primary-color);color:#fff}</style><div class="settings-tabs" id="settings-tabs"><button class="btn btn-secondary active" data-settings-tab="all">All</button><button class="btn btn-secondary" data-settings-tab="company">Company</button><button class="btn btn-secondary" data-settings-tab="operations">Operations</button><button class="btn btn-secondary" data-settings-tab="permissions">Permissions</button><button class="btn btn-secondary" data-settings-tab="attendance">Attendance</button><button class="btn btn-secondary" data-settings-tab="integrations">Integrations</button><button class="btn btn-secondary" data-settings-tab="security">Security</button></div>
            ${this.subscription?.plan?.features?.includes('local_server') ? `<div class="card mb-4"><div class="card-header"><h3><i class="fas fa-server"></i> Local Server Activation</h3></div><div class="card-body"><p class="text-secondary">Request a server activation code. Super Admin approval is required. The raw code is never shown here; it is issued for the local server setup and invalid codes prevent the server from starting.</p>${(this.activationRequests || []).slice(0, 5).map(request => `<p class="status-badge ${request.status === 'active' ? 'success' : 'warning'}">${utils.escapeHtml(request.serverName)} — ${utils.escapeHtml(request.status)}${request.expiresAt ? ` · expires ${ui.formatDate(request.expiresAt)}` : ''}</p>`).join('') || '<p class="text-muted">No activation requests yet.</p>'}<div class="grid-2 gap-3"><div class="form-group"><label>Server name</label><input id="local-server-name" placeholder="Branch office server"></div><div class="form-group"><label>Server ID</label><input id="local-server-id" placeholder="Unique server identifier"></div></div><div class="form-group"><label>Branches for this server</label><div class="grid-2 gap-2">${(this.branches || []).map(branch => `<label class="flex items-center gap-2"><input type="checkbox" class="local-server-branch" value="${branch._id}"> ${utils.escapeHtml(branch.name)} (${utils.escapeHtml(branch.code)})</label>`).join('') || '<span class="text-muted">Create an active branch first.</span>'}</div></div><button class="btn btn-primary" onclick="pageSettings.requestLocalServerActivation()"><i class="fas fa-paper-plane"></i> Request Activation Code</button></div></div>` : ''}
            <div class="card mb-4">
                <div class="card-header"><h3><i class="fas fa-building"></i> Company Information</h3></div>
                <div class="card-body">
                    <div class="grid-2 gap-3"><div class="form-group"><label for="company-name-input">Company name *</label><input id="company-name-input" maxlength="160" value="${utils.escapeHtml(this.companyProfile?.name || '')}" required></div><div class="form-group"><label for="company-email-input">Company email *</label><input id="company-email-input" type="email" value="${utils.escapeHtml(this.companyProfile?.email || '')}" required></div><div class="form-group"><label for="company-phone-input">Company phone *</label><input id="company-phone-input" value="${utils.escapeHtml(this.companyProfile?.phone || '')}" required></div><div class="form-group"><label for="company-country-input">Country</label><input id="company-country-input" value="${utils.escapeHtml(this.companyProfile?.address?.country || '')}"></div><div class="form-group"><label for="company-city-input">City</label><input id="company-city-input" value="${utils.escapeHtml(this.companyProfile?.address?.city || '')}"></div><div class="form-group"><label for="company-street-input">Street</label><input id="company-street-input" value="${utils.escapeHtml(this.companyProfile?.address?.street || '')}"></div><div class="form-group"><label for="company-state-input">State / Region</label><input id="company-state-input" value="${utils.escapeHtml(this.companyProfile?.address?.state || '')}"></div><div class="form-group"><label for="company-zip-input">Postal code</label><input id="company-zip-input" value="${utils.escapeHtml(this.companyProfile?.address?.zipCode || '')}"></div></div>
                    <button class="btn btn-primary" onclick="pageSettings.saveCompanyProfile()"><i class="fas fa-save"></i> Save company information</button>
                </div>
            </div>
            <div class="card mb-4"><div class="card-header"><h3><i class="fas fa-lock"></i> Company Login Security</h3></div><div class="card-body"><p class="text-secondary">Company password changes require approval from the platform Super Admin. The Super Admin never sees the password.</p><div class="grid-2 gap-3"><div class="form-group"><label>Current company password</label><input type="password" id="company-current-password" autocomplete="current-password"></div><div class="form-group"><label>New company password</label><input type="password" id="company-new-password" minlength="8" autocomplete="new-password"></div></div><button class="btn btn-primary" onclick="pageSettings.requestCompanyPasswordChange()"><i class="fas fa-paper-plane"></i> Request Password Change</button></div></div>
            <div class="card mb-4"><div class="card-header"><h3><i class="fas fa-shield-alt"></i> Reports and Accounting Security</h3></div><div class="card-body"><p class="text-secondary">Use a separate password for these sections. It is independent from the employer login password and works online and on an activated local server.</p><div class="form-group"><label class="flex items-center gap-2"><input type="checkbox" id="ra-security-enabled" ${this.reportAccountingSecurity.enabled ? 'checked' : ''}> Require a section password</label></div><div class="form-group"><label>Protected sections</label><select id="ra-security-scope"><option value="reports" ${this.reportAccountingSecurity.scope === 'reports' ? 'selected' : ''}>Reports only</option><option value="accounting" ${this.reportAccountingSecurity.scope === 'accounting' ? 'selected' : ''}>Accounting only</option><option value="both" ${this.reportAccountingSecurity.scope === 'both' ? 'selected' : ''}>Reports and Accounting</option></select></div><div class="form-group"><label>${this.reportAccountingSecurity.passwordSet ? 'New section password' : 'Section password'}</label><input type="password" id="ra-security-password" minlength="8" autocomplete="new-password" placeholder="Minimum 8 characters"></div><button class="btn btn-primary" onclick="pageSettings.saveReportAccountingSecurity()"><i class="fas fa-save"></i> Save security setting</button> <button class="btn btn-secondary" onclick="pageSettings.resetReportAccountingSecurity()"><i class="fas fa-undo"></i> Reset password and disable</button><p class="text-muted text-sm mt-2">${this.reportAccountingSecurity.passwordSet ? 'A section password is set.' : 'No section password is set.'}</p></div></div>
            <div class="card mb-4" id="company-locations">
                <div class="card-header"><h3><i class="fas fa-code-branch"></i> Branches and Warehouses</h3></div>
                <div class="card-body"><p class="text-secondary">Deactivate an active branch or warehouse without deleting its historical records. Deactivation requires Super Admin approval.</p>
                    <div class="grid-2 gap-3">
                        <div><h4>Branches</h4>${(this.branches || []).map(branch => `<div class="flex justify-between items-center p-2 mb-2 rounded" style="background:var(--bg-primary)"><span><strong>${utils.escapeHtml(branch.name)}</strong><small class="block text-muted">${utils.escapeHtml(branch.code || '')} · ${utils.escapeHtml(branch.address?.city || '')}</small></span><button type="button" class="btn btn-sm btn-danger" onclick="pageSettings.deactivateBranch('${branch._id}')">Deactivate</button></div>`).join('') || '<p class="text-muted">No active branches.</p>'}</div>
                        <div><h4>Warehouses</h4>${(this.warehouses || []).map(warehouse => `<div class="flex justify-between items-center p-2 mb-2 rounded" style="background:var(--bg-primary)"><span><strong>${utils.escapeHtml(warehouse.name)}</strong><small class="block text-muted">${utils.escapeHtml(warehouse.code || '')} · ${utils.escapeHtml(warehouse.branch?.name || '')}</small></span><button type="button" class="btn btn-sm btn-danger" onclick="pageSettings.deactivateWarehouse('${warehouse._id}')">Deactivate</button></div>`).join('') || '<p class="text-muted">No active warehouses.</p>'}</div>
                    </div>
                </div>
            </div>
            <div class="card mb-4" id="company-branding">
                <div class="card-header"><h3><i class="fas fa-image"></i> Company Branding</h3></div>
                <div class="card-body"><p class="text-secondary">Upload your company logo or create a simple initials logo. The saved logo is used on company receipts.</p>
                    <div class="flex gap-3 items-center" style="flex-wrap:wrap">
                        ${c.receiptTemplate?.logoUrl ? `<img src="${utils.escapeHtml(utils.resolveAssetUrl(c.receiptTemplate.logoUrl))}" alt="Current company logo" style="max-width:110px;max-height:110px;object-fit:contain" onerror="this.alt='Saved logo could not be loaded';this.style.display='none'">` : '<div class="p-3 rounded" style="background:var(--bg-primary)">No company logo yet</div>'}
                        <div><label class="block mb-2" for="company-logo-file">Choose logo image (PNG, JPEG, or WebP; max 2 MB)</label>
                            <input id="company-logo-file" type="file" accept="image/png,image/jpeg,image/webp" onchange="pageSettings.uploadLogo(this)">
                            <button type="button" class="btn btn-secondary mt-2" onclick="pageSettings.generateLogo()"><i class="fas fa-wand-magic-sparkles"></i> Generate initials logo</button>
                        </div>
                    </div>
                </div>
            </div>

            <div class="grid-2 mb-4">
                <div class="card">
                    <div class="card-header">
                        <h3><i class="fas fa-tags"></i> Categories</h3>
                        <button class="btn btn-primary btn-sm" onclick="pageSettings.showAddCategory()">+ Add</button>
                    </div>
                    <div class="card-body">
                        ${(c.categories || []).map(cat => `
                            <div class="flex justify-between items-center p-2 mb-1 rounded" style="background:var(--bg-primary);">
                                <span>${cat.name}</span>
                                <button class="btn btn-icon text-danger" onclick="pageSettings.removeCategory('${cat.slug}')"><i class="fas fa-times"></i></button>
                            </div>
                        `).join('') || '<p class="text-muted">No categories</p>'}
                    </div>
                </div>

                <div class="card">
                    <div class="card-header">
                        <h3><i class="fas fa-ruler"></i> Units</h3>
                        <button class="btn btn-primary btn-sm" onclick="pageSettings.showAddUnit()">+ Add</button>
                    </div>
                    <div class="card-body">
                        ${(c.units || []).map(u => `
                            <div class="flex justify-between items-center p-2 mb-1 rounded" style="background:var(--bg-primary);">
                                <span>${u.name} ${u.abbreviation ? '(' + u.abbreviation + ')' : ''}</span>
                                <button class="btn btn-icon text-danger" onclick="pageSettings.removeUnit('${u.name}')"><i class="fas fa-times"></i></button>
                            </div>
                        `).join('') || '<p class="text-muted">No units</p>'}
                    </div>
                </div>
            </div>

            <div class="grid-2 mb-4">
                <div class="card">
                    <div class="card-header">
                        <h3><i class="fas fa-list"></i> Custom Fields</h3>
                        <button class="btn btn-primary btn-sm" onclick="pageSettings.showAddField()">+ Add</button>
                    </div>
                    <div class="card-body">
                        ${(c.customFields || []).map(f => `
                            <div class="flex justify-between items-center p-2 mb-1 rounded" style="background:var(--bg-primary);">
                                <span>${f.label} <small class="text-muted">(${f.key} · ${f.type}${f.required ? ' · required' : ''})</small></span>
                                <button class="btn btn-icon text-danger" onclick="pageSettings.removeField('${f.key}')"><i class="fas fa-times"></i></button>
                            </div>
                        `).join('') || '<p class="text-muted">No custom fields</p>'}
                    </div>
                </div>

                <div class="card">
                    <div class="card-header"><h3><i class="fas fa-money-bill"></i> Currency</h3></div>
                    <div class="card-body">
                        <div class="grid-2 gap-3">
                            <div class="form-group"><label>Code</label><input type="text" id="cur-code" value="${c.currency?.code || 'XAF'}"></div>
                            <div class="form-group"><label>Symbol</label><input type="text" id="cur-symbol" value="${c.currency?.symbol || 'XAF'}"></div>
                        </div>
                        <button class="btn btn-primary btn-sm" onclick="pageSettings.saveCurrency()"><i class="fas fa-save"></i> Save Currency</button>
                    </div>
                </div>
            </div>

            <div class="card">
                <div class="card-header"><h3><i class="fas fa-file-alt"></i> Receipt Template</h3></div>
                <div class="card-body">
                    <div class="form-group"><label>Header Text</label><input type="text" id="rt-header" value="${c.receiptTemplate?.headerText || ''}"></div>
                    <div class="form-group"><label>Footer Text</label><input type="text" id="rt-footer" value="${c.receiptTemplate?.footerText || ''}"></div>
                    <div class="flex gap-3 mb-3">
                        <label class="flex items-center gap-1"><input type="checkbox" id="rt-tax" ${c.receiptTemplate?.showTax ? 'checked' : ''}> Show Tax</label>
                        <label class="flex items-center gap-1"><input type="checkbox" id="rt-disc" ${c.receiptTemplate?.showDiscount ? 'checked' : ''}> Show Discount</label>
                        <label class="flex items-center gap-1"><input type="checkbox" id="rt-wh" ${c.receiptTemplate?.showWarehouse ? 'checked' : ''}> Show Warehouse</label>
                    </div>
                    <button class="btn btn-primary" onclick="pageSettings.saveTemplate()"><i class="fas fa-save"></i> Save Template</button>
                </div>
            </div>
            <div class="card mt-4">
                <div class="card-header"><h3><i class="fas fa-user-shield"></i> Manager Administration Access</h3></div>
                <div class="card-body"><p class="text-secondary">Managers cannot see these administration pages unless you enable them. Every assignment or permission change they submit still waits for employer approval.</p>
                    <div class="grid-2 gap-2">
                        <label class="flex items-center gap-2"><input type="checkbox" id="mgr-access-warehouses" ${companySettings.managerAccess?.warehouses ? 'checked' : ''}> Allow Warehouse page</label>
                        <label class="flex items-center gap-2"><input type="checkbox" id="mgr-access-users" ${companySettings.managerAccess?.users ? 'checked' : ''}> Allow User &amp; Role page</label>
                        <label class="flex items-center gap-2"><input type="checkbox" id="mgr-access-permissions" ${companySettings.managerAccess?.taskPermissions ? 'checked' : ''}> Allow Task Permissions page</label>
                        <label class="flex items-center gap-2"><input type="checkbox" id="mgr-access-applications" ${companySettings.managerAccess?.applications ? 'checked' : ''}> Allow Applications page</label>
                    </div>
                    <button class="btn btn-primary mt-3" onclick="pageSettings.saveManagerAccess()"><i class="fas fa-save"></i> Save manager access</button>
                </div>
            </div>
            <div class="card mt-4">
                <div class="card-header"><h3><i class="fas fa-clock"></i> Attendance Settings</h3></div>
                <div class="card-body">
                    <div class="grid-2 gap-3">
                        <div class="form-group"><label>Clock-in Time</label><input type="time" id="att-start" value="${companySettings.workingHours?.start || '08:00'}"></div>
                        <div class="form-group"><label>Clock-out Time</label><input type="time" id="att-end" value="${companySettings.workingHours?.end || '17:00'}"></div>
                    </div>
                    <div class="grid-2 gap-3">
                        <div class="form-group"><label>Phone attendance location</label><select id="att-method"><option value="phone" ${companySettings.attendance?.method === 'phone' ? 'selected' : ''}>Employee phones</option><option value="both" ${companySettings.attendance?.method === 'both' ? 'selected' : ''}>Phones and biometric</option><option value="biometric" ${companySettings.attendance?.method === 'biometric' ? 'selected' : ''}>Biometric only</option></select></div>
                        <div class="form-group"><label>Allowed radius (metres)</label><input type="number" id="att-radius" min="10" max="10000" value="${companySettings.attendance?.radiusMeters || 150}"></div>
                    </div>
                    <div class="grid-2 gap-3">
                        <div class="form-group"><label>Exact location latitude</label><input type="number" step="any" id="att-lat" value="${companySettings.attendance?.latitude ?? ''}" placeholder="e.g. 3.8480"></div>
                        <div class="form-group"><label>Exact location longitude</label><input type="number" step="any" id="att-lng" value="${companySettings.attendance?.longitude ?? ''}" placeholder="e.g. 11.5021"></div>
                    </div>
                    <label class="flex items-center gap-2 mb-2"><input type="checkbox" id="att-location" ${companySettings.attendance?.requireLocation ? 'checked' : ''}> Require employees to share their location</label>
                    <label class="flex items-center gap-2 mb-2"><input type="checkbox" id="att-device-block" ${companySettings.attendance?.blockSharedPhone !== false ? 'checked' : ''}> Block one phone from clocking in multiple employees per day</label>
                    <div class="form-group"><label>End-of-day report time</label><input type="time" id="att-eod-time" value="${this.companyProfile?.settings?.endOfDayReportTime || '22:00'}"><small class="text-muted">Saved as the company’s preferred report time; automated delivery still needs a configured delivery integration.</small></div>
                    <div class="grid-2 gap-3">
                        <div class="form-group"><label id="att-ded-label">Absence deduction percentage</label><select id="att-ded-mode" onchange="pageSettings.updateDeductionLabels()"><option value="percentage" ${(companySettings.absenceDeductionMode || 'percentage') === 'percentage' ? 'selected' : ''}>Percentage of daily salary</option><option value="fixed" ${companySettings.absenceDeductionMode === 'fixed' ? 'selected' : ''}>Fixed amount per absent day</option></select><input type="number" id="att-ded-value" min="0" step="0.01" value="${companySettings.absenceDeductionMode === 'fixed' ? (companySettings.absenceDeductionAmount || 0) : ((companySettings.absenceDeductionRate || 0.1) * 100)}" placeholder="Enter deduction value"><small id="att-ded-help" class="text-muted"></small></div>
                        <div class="form-group"><label>Auto-Deduct Absence</label>
                            <select id="att-auto">
                                <option value="true" ${companySettings.autoDeductAbsence ? 'selected' : ''}>Yes</option>
                                <option value="false" ${!companySettings.autoDeductAbsence ? 'selected' : ''}>No</option>
                            </select>
                        </div>
                    </div>
                    <div class="grid-2 gap-3">
                            <div class="form-group"><label id="att-late-label">Late deduction percentage</label><select id="att-late-mode" onchange="pageSettings.updateDeductionLabels()"><option value="percentage" ${(companySettings.lateDeductionMode || 'percentage') === 'percentage' ? 'selected' : ''}>Percentage of daily rate per late hour</option><option value="fixed" ${companySettings.lateDeductionMode === 'fixed' ? 'selected' : ''}>Fixed amount per late hour</option></select><input type="number" id="att-late-value" min="0" step="0.01" value="${companySettings.lateDeductionMode === 'fixed' ? (companySettings.lateDeductionAmount || 0) : ((companySettings.lateDeductionRate || 0.5) * 100)}" placeholder="Enter deduction value"><small id="att-late-help" class="text-muted"></small></div>
                            <div class="form-group"><label>Auto-Deduct Late</label>
                                <select id="att-late-auto">
                                    <option value="true" ${companySettings.autoDeductLate ? 'selected' : ''}>Yes</option>
                                    <option value="false" ${!companySettings.autoDeductLate ? 'selected' : ''}>No</option>
                                </select>
                            </div>
                    </div>
                    <div class="form-group"><label>Late Grace Period (minutes)</label>
                            <input type="number" id="att-grace" min="0" value="${companySettings.lateGraceMinutes || 15}">
                            <small class="text-muted">No deduction if late by this many minutes or less</small>
                    </div>
                    <div class="grid-2 gap-3"><div class="form-group"><label>Early departure rule</label><select id="att-early-mode"><option value="percentage" ${(companySettings.earlyDepartureDeductionMode||'percentage')==='percentage'?'selected':''}>Percentage of daily rate per hour</option><option value="fixed" ${companySettings.earlyDepartureDeductionMode==='fixed'?'selected':''}>Fixed amount per hour</option></select><input type="number" id="att-early-value" min="0" step="0.01" value="${companySettings.earlyDepartureDeductionMode==='fixed'?(companySettings.earlyDepartureDeductionAmount||0):((companySettings.earlyDepartureDeductionRate||0)*100)}"><label>Auto-deduct early departure</label><select id="att-early-auto"><option value="false" ${companySettings.autoDeductEarlyDeparture?'':'selected'}>No</option><option value="true" ${companySettings.autoDeductEarlyDeparture?'selected':''}>Yes</option></select><label>Early departure grace (minutes)</label><input type="number" id="att-early-grace" min="0" max="240" value="${companySettings.earlyDepartureGraceMinutes||0}"><small>Disabled by default. Confirm company policy and local rules before enabling.</small></div></div>
                    <button class="btn btn-primary" onclick="pageSettings.saveAttendance()"><i class="fas fa-save"></i> Save</button>
                </div>
            </div>
            <div class="card mt-4">
                <div class="card-header"><h3><i class="fas fa-clipboard-list"></i> Manager End-of-Day Report Access</h3></div>
                <div class="card-body"><p class="text-secondary">Choose which sections managers may see in saved reports for their own branch. Employers retain the full company report. Profit and cost details are always removed from the manager view.</p>
                    <div class="grid-2 gap-2">${reportSections.map(([key,label]) => `<label class="flex items-center gap-2"><input type="checkbox" class="eod-manager-section" value="${key}" ${managerSections.includes(key) ? 'checked' : ''}> ${label}</label>`).join('')}</div>
                    <button class="btn btn-primary mt-3" onclick="pageSettings.saveManagerReportSettings()"><i class="fas fa-save"></i> Save manager report access</button>
                </div>
            </div>
            ${CONFIG.FEATURES.WHATSAPP ? `<div class="card mt-4"><div class="card-header"><h3><i class="fab fa-whatsapp"></i> WhatsApp group analysis</h3></div><div class="card-body"><p>Only messages delivered by the configured provider webhook from listed groups are analyzed. Tell group members before monitoring; AI findings are suggestions, not automatic actions.</p><div class="form-group"><label>WhatsApp Phone Number ID</label><input id="wa-number-id" value="${utils.escapeHtml(c.whatsappIntegration?.phoneNumberId || '')}"></div><div class="form-group"><label>Monitored group IDs (one per line)</label><textarea id="wa-group-ids" rows="4">${utils.escapeHtml((c.whatsappIntegration?.monitoredGroupIds || []).join('\n'))}</textarea></div><label><input type="checkbox" id="wa-group-enabled" ${c.whatsappIntegration?.groupAnalysisEnabled ? 'checked' : ''}> Enable group message analysis</label><div class="mt-2"><button class="btn btn-primary" onclick="pageSettings.saveWhatsAppGroups()">Save WhatsApp settings</button></div><div id="wa-group-status" class="mt-2"></div></div></div>` : ''}
            <div class="card mt-4">
                <div class="card-header"><h3><i class="fas fa-fingerprint"></i> Attendance Device</h3></div>
                <div class="card-body">
                    <div id="device-status">${ui.loader()}</div>
                    <div class="mt-3">
                        <label for="attendance-device-type">Attendance method</label>
                        <select id="attendance-device-type" class="mb-2"><option value="phone">Employee phone / browser account</option><option value="biometric_reader">Compatible fingerprint terminal</option></select>
                        <button class="btn btn-primary" onclick="pageSettings.registerDevice()"><i class="fas fa-plus"></i> Register Attendance Device</button>
                        <p class="text-sm text-secondary mt-2">Phone/browser attendance uses the employee’s signed-in account. A fingerprint reader must support a vendor integration that sends authenticated events to StockGuardPro; a generic USB reader cannot be read directly by a website.</p>
                    </div>
                </div>
            </div>
            <div class="card mt-4">
                <div class="card-header"><h3><i class="fas fa-key"></i> Change Password</h3></div>
                <div class="card-body">
                        <div class="form-group">
                            <label>Current Password</label>
                            <input type="password" id="cp-current">
                         </div>
                         <div class="form-group">
                            <label>New Password</label>
                            <input type="password" id="cp-new" minlength="8">
                        </div>
                         <div class="form-group">
                             <label>Confirm New Password</label>
                             <input type="password" id="cp-confirm">
                        </div>
                         <button class="btn btn-primary" onclick="pageSettings.changePassword()">
                             <i class="fas fa-save"></i> Change Password
                        </button>
                </div>
            </div>
        `;  
        this.renderLocationLifecycle();
        this.setupSettingsTabs(container);
        if (!this.subscription?.plan?.features?.includes('local_server')) {
            const notice = document.createElement('div');
            notice.className = 'card mb-4';
            notice.innerHTML = `<div class="card-header"><h3><i class="fas fa-server"></i> Local Server Activation</h3></div><div class="card-body"><p class="text-secondary">Local server activation is not enabled on your current plan.</p><p class="text-muted">Ask the Super Admin to add the <code>local_server</code> feature to your company plan. Once enabled, the activation request form will appear here.</p></div>`;
            container.prepend(notice);
        }
        this.updateDeductionLabels();
        this.loadDeviceStatus();
    }

    renderLocationLifecycle() {
        const box = document.getElementById('company-locations');
        if (!box) return;
        const row = (label, name, meta, buttons) => `<div class="flex justify-between items-center p-2 mb-2 rounded" style="background:var(--bg-primary)"><span><strong>${utils.escapeHtml(name)}</strong><small class="block text-muted">${utils.escapeHtml(meta || '')}</small></span><span>${buttons}</span></div>`;
        box.innerHTML = `<div class="card-header"><h3><i class="fas fa-code-branch"></i> Branches and Warehouses</h3></div><div class="card-body"><p class="text-secondary">Deactivation temporarily stops operations. Deletion requires Super Admin approval, keeps historical data, and is purged after 30 days while archived transaction records remain.</p><div class="grid-2 gap-3"><div><h4>Active branches</h4>${(this.branches || []).map(b => row('Branch', b.name, `${b.code || ''} · ${b.address?.city || ''}`, `<button class="btn btn-sm btn-warning" onclick="pageSettings.deactivateBranch('${b._id}')">Deactivate</button> <button class="btn btn-sm btn-danger" onclick="pageSettings.requestDeleteBranch('${b._id}')">Delete</button>`)).join('') || '<p class="text-muted">No active branches.</p>'}</div><div><h4>Active warehouses</h4>${(this.warehouses || []).map(w => row('Warehouse', w.name, `${w.code || ''} · ${w.branch?.name || ''}`, `<button class="btn btn-sm btn-warning" onclick="pageSettings.deactivateWarehouse('${w._id}')">Deactivate</button> <button class="btn btn-sm btn-danger" onclick="pageSettings.requestDeleteWarehouse('${w._id}')">Delete</button>`)).join('') || '<p class="text-muted">No active warehouses.</p>'}</div></div><div class="grid-2 gap-3 mt-4"><div><h4>Inactive branches</h4>${(this.inactiveBranches || []).map(b => row('Branch', b.name, b.deactivationReason || 'Temporarily inactive', `<button class="btn btn-sm btn-primary" onclick="pageSettings.reactivateBranch('${b._id}')">Reactivate</button>`)).join('') || '<p class="text-muted">No inactive branches.</p>'}</div><div><h4>Inactive warehouses</h4>${(this.inactiveWarehouses || []).map(w => row('Warehouse', w.name, w.deactivationReason || 'Temporarily inactive', `<button class="btn btn-sm btn-primary" onclick="pageSettings.reactivateWarehouse('${w._id}')">Reactivate</button>`)).join('') || '<p class="text-muted">No inactive warehouses.</p>'}</div></div><div class="grid-2 gap-3 mt-4"><div><h4>Deleted branches</h4>${(this.deletedBranches || []).map(b => row('Branch', b.name, b.deletionReason || 'Deleted; retained for 30 days', `<button class="btn btn-sm btn-secondary" onclick="pageSettings.requestRestoreBranch('${b._id}')">Request restore</button>`)).join('') || '<p class="text-muted">No deleted branches.</p>'}</div><div><h4>Deleted warehouses</h4>${(this.deletedWarehouses || []).map(w => row('Warehouse', w.name, w.deletionReason || 'Deleted; retained for 30 days', `<button class="btn btn-sm btn-secondary" onclick="pageSettings.requestRestoreWarehouse('${w._id}')">Request restore</button>`)).join('') || '<p class="text-muted">No deleted warehouses.</p>'}</div></div></div>`;
    }

    setupSettingsTabs(container) {
        const category = text => {
            const value = text.toLowerCase();
            if (/password|company login security|change password/.test(value)) return 'security';
            if (/manager administration|manager end-of-day report access|manager report access/.test(value)) return 'permissions';
            if (/attendance|attendance device|clock-in|clock-out|deduction/.test(value)) return 'attendance';
            if (/whatsapp|local server|integration/.test(value)) return 'integrations';
            if (/category|custom field|unit|currency|receipt template|branch|warehouse/.test(value)) return 'operations';
            if (/company information|company branding|company login/.test(value)) return 'company';
            return 'company';
        };
        const cards = [...container.querySelectorAll('.card')];
        container.querySelectorAll('[data-settings-tab]').forEach(button => button.addEventListener('click', () => {
            const selected = button.dataset.settingsTab;
            container.querySelectorAll('[data-settings-tab]').forEach(item => item.classList.toggle('active', item === button));
            cards.forEach(card => { card.hidden = selected !== 'all' && category(card.textContent || '') !== selected; });
        }));
    }
    async saveCompanyName() {
        const input = document.getElementById('company-name-input');
        const name = input?.value.trim();
        if (!name) { ui.showToast('warning', 'Validation', 'Company name is required'); return; }
        try {
            const result = await api.put('/company/profile', { name });
            this.companyProfile = result.company;
            await window.app?.refreshCompanyBranding();
            ui.showToast('success', 'Company name updated', 'The new name will appear across the system and on receipts.');
        } catch (err) { ui.showToast('error', 'Could not update company name', err.message); }
    }
    async saveCompanyProfile() {
        const data = { name: document.getElementById('company-name-input')?.value.trim(), email: document.getElementById('company-email-input')?.value.trim(), phone: document.getElementById('company-phone-input')?.value.trim(), address: { country: document.getElementById('company-country-input')?.value.trim(), city: document.getElementById('company-city-input')?.value.trim(), street: document.getElementById('company-street-input')?.value.trim(), state: document.getElementById('company-state-input')?.value.trim(), zipCode: document.getElementById('company-zip-input')?.value.trim() } };
        if (!data.name || !data.email || !data.phone) return ui.showToast('warning', 'Validation', 'Company name, email and phone are required');
        try { const result = await api.put('/company/profile', data); this.companyProfile = result.company; await window.app?.refreshCompanyBranding(); ui.showToast('success', 'Company information updated', 'Company contact and address details were saved.'); }
        catch (err) { ui.showToast('error', 'Could not update company information', err.message); }
    }
    async saveAttendance() {
        try {
            const absenceMode = document.getElementById('att-ded-mode').value;
            const absenceValue = Number(document.getElementById('att-ded-value').value || 0);
            const lateMode = document.getElementById('att-late-mode').value;
            const lateValue = Number(document.getElementById('att-late-value').value || 0);
            const earlyMode = document.getElementById('att-early-mode').value;
            const earlyValue = Number(document.getElementById('att-early-value').value || 0);
            const settings = {
                workingHours: {
                    start: document.getElementById('att-start').value,
                    end: document.getElementById('att-end').value
                },
                endOfDayReportTime: document.getElementById('att-eod-time').value,
                absenceDeductionRate: absenceMode === 'percentage' ? absenceValue / 100 : 0,
                absenceDeductionMode: absenceMode,
                absenceDeductionAmount: absenceMode === 'fixed' ? absenceValue : 0,
                autoDeductAbsence: document.getElementById('att-auto').value === 'true',
                lateDeductionRate: lateMode === 'percentage' ? lateValue / 100 : 0,
                lateDeductionMode: lateMode,
                lateDeductionAmount: lateMode === 'fixed' ? lateValue : 0,
                autoDeductLate: document.getElementById('att-late-auto').value === 'true',
                lateGraceMinutes: parseInt(document.getElementById('att-grace').value)
                ,earlyDepartureDeductionMode: earlyMode,
                earlyDepartureDeductionRate: earlyMode === 'percentage' ? earlyValue / 100 : 0,
                earlyDepartureDeductionAmount: earlyMode === 'fixed' ? earlyValue : 0,
                autoDeductEarlyDeparture: document.getElementById('att-early-auto').value === 'true',
                earlyDepartureGraceMinutes: parseInt(document.getElementById('att-early-grace').value)
                ,attendance: {
                    method: document.getElementById('att-method').value,
                    latitude: document.getElementById('att-lat').value,
                    longitude: document.getElementById('att-lng').value,
                    radiusMeters: parseInt(document.getElementById('att-radius').value),
                    requireLocation: document.getElementById('att-location').checked,
                    blockSharedPhone: document.getElementById('att-device-block').checked
                }
            };
            const res = await fetch(`${CONFIG.API_BASE_URL}/company/settings`, {
                method: 'PUT',
                headers: auth.getAuthHeaders(),
                body: JSON.stringify({ settings })
            });
            if (!res.ok) throw new Error('Failed');
            ui.showToast('success', 'Saved', 'Attendance settings updated');
        } catch (err) { ui.showToast('error', 'Error', err.message); }
    }

    updateDeductionLabels() {
        const absenceFixed = document.getElementById('att-ded-mode')?.value === 'fixed';
        const lateFixed = document.getElementById('att-late-mode')?.value === 'fixed';
        const absenceLabel = document.getElementById('att-ded-label');
        const absenceHelp = document.getElementById('att-ded-help');
        const lateLabel = document.getElementById('att-late-label');
        const lateHelp = document.getElementById('att-late-help');
        if (absenceLabel) absenceLabel.textContent = absenceFixed ? 'Absence deduction amount per day' : 'Absence deduction percentage per day';
        if (absenceHelp) absenceHelp.textContent = absenceFixed ? 'Enter one currency amount for each absent day.' : 'Enter the percentage of the employee’s daily salary.';
        if (lateLabel) lateLabel.textContent = lateFixed ? 'Late deduction amount per hour' : 'Late deduction percentage per hour';
        if (lateHelp) lateHelp.textContent = lateFixed ? 'Enter one currency amount for each late hour after grace time.' : 'Enter the percentage of the daily rate for each late hour.';
    }

    async saveManagerReportSettings() {
        try {
            const endOfDayManagerSections = [...document.querySelectorAll('.eod-manager-section:checked')].map(input => input.value);
            await api.put('/company/settings', { settings: { endOfDayManagerSections } });
            this.companyProfile.settings.endOfDayManagerSections = endOfDayManagerSections;
            ui.showToast('success', 'Saved', 'Manager report sections updated');
        } catch (err) { ui.showToast('error', 'Could not save report access', err.message); }
    }

    async saveManagerAccess() {
        try {
            const managerAccess = {
                warehouses: document.getElementById('mgr-access-warehouses').checked,
                users: document.getElementById('mgr-access-users').checked,
                taskPermissions: document.getElementById('mgr-access-permissions').checked,
                applications: document.getElementById('mgr-access-applications').checked
            };
            await api.put('/company/settings', { settings: { managerAccess } });
            this.companyProfile.settings.managerAccess = managerAccess;
            auth.company.settings = { ...(auth.company.settings || {}), managerAccess };
            localStorage.setItem(CONFIG.STORAGE_KEYS.COMPANY, JSON.stringify(auth.company));
            ui.showToast('success', 'Saved', 'Manager administration access updated.');
            ui.renderSidebar(resolveMenu(auth.user));
        } catch (err) { ui.showToast('error', 'Could not save manager access', err.message); }
    }

    async saveWhatsAppGroups() {
        try {
            const monitoredGroupIds = document.getElementById('wa-group-ids').value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
            const res = await api.put('/whatsapp/group-settings', { phoneNumberId: document.getElementById('wa-number-id').value.trim(), monitoredGroupIds, enabled: document.getElementById('wa-group-enabled').checked });
            document.getElementById('wa-group-status').textContent = `Saved. Monitoring ${res.monitoredGroupCount} group(s). Configure provider webhook and app secret on the backend.`;
        } catch (err) { ui.showToast('error','Could not save WhatsApp settings',err.message); }
    }

    async loadDeviceStatus() {
        try {
            const res = await deviceApi.current();
            const el = document.getElementById('device-status');
            if (!el) return;
            if (res.device) {
                el.innerHTML = `
                    <div class="p-3 rounded" style="background:var(--success-light);">
                        <p class="text-sm"><strong>Active:</strong> ${res.device.name}</p>
                        <p class="text-xs text-muted">Device ID: ${res.device.deviceId}</p>
                        <button class="btn btn-sm btn-danger mt-2" onclick="pageSettings.deactivateDevice('${res.device.id}')">Deactivate</button>
                    </div>`;
            } else {
                el.innerHTML = `<p class="text-muted">No device registered</p>`;
            }
        } catch (err) { console.error(err); }
    }

    async registerDevice() {
        const type = document.getElementById('attendance-device-type')?.value || 'phone';
        const name = prompt('Device name:', type === 'biometric_reader' ? 'Fingerprint terminal' : 'Attendance phone');
        if (!name) return;
        try {
            const deviceId = prompt('Unique device ID supplied by the terminal/vendor:', type === 'biometric_reader' ? '' : 'PHONE_' + crypto.randomUUID());
            if (!deviceId) return;
            const res = await deviceApi.register({ name, deviceId, type });
            alert(`Registered. Configure the trusted terminal/vendor to call the backend attendance device-event endpoint over HTTPS.\n\nDevice API key (shown once; store securely on the terminal):\n${res.apiKey}`);
            this.loadDeviceStatus();
        } catch (err) { ui.showToast('error', 'Error', err.message); }
    }

    async deactivateDevice(id) {
        if (!confirm('Deactivate this device?')) return;
        try { await deviceApi.remove(id); ui.showToast('success', 'Deactivated', 'Done'); this.loadDeviceStatus(); }
        catch (err) { ui.showToast('error', 'Error', err.message); }
    }

    showAddCategory() {
        const content = `<div class="form-group"><label>Category Name</label><input type="text" id="nc-name" required></div>`;
        const footer = `
            <button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button>
            <button class="btn btn-primary" onclick="pageSettings.addCategory()">Add</button>
        `;
        ui.showModal('Add Category', content, footer);
    }

    async addCategory() {
        try {
            await settingsApi.addCategory({ name: document.getElementById('nc-name').value });
            ui.closeModal(); ui.showToast('success', 'Added', 'Category added');
            this.render(document.getElementById('page-content'));
        } catch (err) { ui.showToast('error', 'Error', err.message); }
    }

    async removeCategory(slug) {
        if (!confirm(`Remove category "${slug}"?`)) return;
        try { await settingsApi.removeCategory(slug); ui.showToast('success', 'Removed', 'Category removed'); this.render(document.getElementById('page-content')); }
        catch (err) { ui.showToast('error', 'Error', err.message); }
    }

    showAddUnit() {
        const content = `
            <div class="form-group"><label>Unit Name</label><input type="text" id="nu-name" required></div>
            <div class="form-group"><label>Abbreviation</label><input type="text" id="nu-abbr"></div>
        `;
        const footer = `
            <button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button>
            <button class="btn btn-primary" onclick="pageSettings.addUnit()">Add</button>
        `;
        ui.showModal('Add Unit', content, footer);
    }

    async addUnit() {
        try {
            await settingsApi.addUnit({
                name: document.getElementById('nu-name').value,
                abbreviation: document.getElementById('nu-abbr').value
            });
            ui.closeModal(); ui.showToast('success', 'Added', 'Unit added');
            this.render(document.getElementById('page-content'));
        } catch (err) { ui.showToast('error', 'Error', err.message); }
    }

    async removeUnit(name) {
        if (!confirm(`Remove unit "${name}"?`)) return;
        try { await settingsApi.removeUnit(encodeURIComponent(name)); ui.showToast('success', 'Removed', 'Unit removed'); this.render(document.getElementById('page-content')); }
        catch (err) { ui.showToast('error', 'Error', err.message); }
    }
    async changePassword() {
        const current = document.getElementById('cp-current').value;
        const newP = document.getElementById('cp-new').value;
        const confirm = document.getElementById('cp-confirm').value;
        
        if (newP !== confirm) {
            ui.showToast('warning', 'Validation', 'Passwords do not match');
            return;
        }
        if (newP.length < 8) {
            ui.showToast('warning', 'Validation', 'Password must be 8+ characters');
            return;
        }
        
        try {
            const result = await authApi.changePassword(current, newP);
            ui.showToast(result.pendingApproval ? 'info' : 'success', result.pendingApproval ? 'Approval requested' : 'Changed', result.message || 'Password updated');
            document.getElementById('cp-current').value = '';
            document.getElementById('cp-new').value = '';
            document.getElementById('cp-confirm').value = '';
        } catch (err) {
            ui.showToast('error', 'Error', err.message);
        }
    }

    showAddField() {
        const content = `
            <div class="grid-2 gap-3">
                <div class="form-group"><label>Key (unique)</label><input type="text" id="nf-key" required placeholder="warranty_months"></div>
                <div class="form-group"><label>Label</label><input type="text" id="nf-label" required placeholder="Warranty (months)"></div>
            </div>
            <div class="form-group"><label>Type</label>
                <select id="nf-type">
                    <option value="text">Text</option>
                    <option value="number">Number</option>
                    <option value="date">Date</option>
                    <option value="boolean">Yes/No</option>
                </select>
            </div>
            <div class="form-group"><label><input type="checkbox" id="nf-required"> Required</label></div>
        `;
        const footer = `
            <button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button>
            <button class="btn btn-primary" onclick="pageSettings.addField()">Add</button>
        `;
        ui.showModal('Add Custom Field', content, footer);
    }

    async addField() {
        try {
            await settingsApi.addField({
                key: document.getElementById('nf-key').value.toLowerCase().replace(/\s+/g, '_'),
                label: document.getElementById('nf-label').value,
                type: document.getElementById('nf-type').value,
                required: document.getElementById('nf-required').checked
            });
            ui.closeModal(); ui.showToast('success', 'Added', 'Field added');
            this.render(document.getElementById('page-content'));
        } catch (err) { ui.showToast('error', 'Error', err.message); }
    }

    async removeField(key) {
        if (!confirm(`Remove field "${key}"?`)) return;
        try { await settingsApi.removeField(key); ui.showToast('success', 'Removed', 'Field removed'); this.render(document.getElementById('page-content')); }
        catch (err) { ui.showToast('error', 'Error', err.message); }
    }

    async saveCurrency() {
        try {
            await settingsApi.updateCurrency({
                code: document.getElementById('cur-code').value,
                symbol: document.getElementById('cur-symbol').value
            });
            ui.showToast('success', 'Saved', 'Currency updated');
        } catch (err) { ui.showToast('error', 'Error', err.message); }
    }

    async saveTemplate() {
        try {
            await settingsApi.updateReceiptTemplate({
                headerText: document.getElementById('rt-header').value,
                footerText: document.getElementById('rt-footer').value,
                showTax: document.getElementById('rt-tax').checked,
                showDiscount: document.getElementById('rt-disc').checked,
                showWarehouse: document.getElementById('rt-wh').checked
            });
            ui.showToast('success', 'Saved', 'Template updated');
        } catch (err) { ui.showToast('error', 'Error', err.message); }
    }
    async uploadLogo(input) {
    if (!input.files?.length) return;
    const file = input.files[0];
    const fd = new FormData();
    fd.append('logo', file);
    try {
        const res = await fetch(`${CONFIG.API_BASE_URL}/logo/upload`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${auth.token}` },
            body: fd
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error);
        ui.showToast('success', 'Uploaded', 'Logo saved');
        await window.app?.refreshCompanyBranding();
        this.render(document.getElementById('page-content'));
    } catch (err) { ui.showToast('error', 'Error', err.message); }
}

    async generateLogo() {
        try {
            const res = await fetch(`${CONFIG.API_BASE_URL}/logo/generate`, {
                method: 'POST',
                headers: auth.getAuthHeaders()
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error);
            ui.showToast('success', 'Generated', 'Auto-logo created');
            await window.app?.refreshCompanyBranding();
            this.render(document.getElementById('page-content'));
        } catch (err) { ui.showToast('error', 'Error', err.message); }
    }
}

const pageSettings = new SettingsPage();
