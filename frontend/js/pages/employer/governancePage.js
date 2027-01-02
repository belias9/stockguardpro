const employerScopes = ['governance','people','workforce','accounting','inventory','operations','communications','analytics','administration'];
class GovernancePage {
    async render(container) {
        container.innerHTML = `<div class="card mb-3"><div class="card-header"><h3>Company ownership & governance</h3></div><div class="card-body">
            <p>Record each owner in the table. Ownership and voting percentages should match the company’s legal records.</p>
            <div class="form-group"><label for="gov-structure">Company structure</label><select id="gov-structure"><option value="private">Private company</option><option value="joint_stock">Joint-stock / shareholder company</option></select></div>
            <div class="flex justify-between items-center mt-3"><h4>Shareholders</h4><div class="flex gap-2"><button class="btn btn-secondary" onclick="pageGovernance.addShareholder()"><i class="fas fa-plus"></i> Add manually</button><button class="btn btn-primary" onclick="pageGovernance.showInvite()"><i class="fas fa-envelope"></i> Invite by email</button></div></div>
            <div id="gov-shareholders" class="mt-2"></div><p id="gov-ownership-summary" class="text-secondary mt-2"></p>
            <button class="btn btn-primary mt-2" onclick="pageGovernance.saveGovernance()">Save ownership</button>
            <h4 class="mt-4">Email invitations</h4><p class="text-secondary">Invitees provide contact details and complete a passkey signature from the secure link. Their device uses fingerprint, face unlock, or its screen lock if supported; StockGuardPro does not receive biometric data.</p><div id="gov-invitations">${ui.loader()}</div>
        </div></div><div class="card mb-3"><div class="card-header"><h3>Monthly shareholder profit estimate</h3></div><div class="card-body"><p class="text-secondary">This shows each owner’s estimated share of recorded gross profit, calculated from confirmed sales and ownership percentage. It is not net profit, a declared dividend, or an amount paid out.</p><div id="gov-profit-share">${ui.loader()}</div></div></div><div class="card"><div class="card-header"><h3>Co-employer access</h3></div><div class="card-body"><p>The primary employer controls which company areas additional employer accounts can access.</p><div id="co-employers">${ui.loader()}</div></div></div>`;
        await this.load();
    }
    async load() {
        try {
            const [g, e, profit, invitations] = await Promise.all([api.get('/company/governance'), api.get('/company/employers'), api.get('/company/governance/profit-shares?months=12'), api.get('/shareholder-invitations')]);
            document.getElementById('gov-structure').value = g.governance?.structure || 'private';
            this.shareholders = (g.governance?.shareholders || []).map(item => ({ ...item, name: item.name || '', email: item.email || '', shares: item.shares ?? 0, ownershipPercent: item.ownershipPercent ?? 0, votingPercent: item.votingPercent ?? item.ownershipPercent ?? 0 }));
            this.renderShareholders();
            this.renderProfitShares(profit);
            this.renderInvitations(invitations.invitations || []);
            const box = document.getElementById('co-employers');
            box.innerHTML = (e.employers || []).map(u => `<div class="card mb-2"><div class="card-body"><strong>${utils.escapeHtml(u.firstName)} ${utils.escapeHtml(u.lastName)}${u.isPrimary ? ' (Primary employer)' : ''}</strong>${u.isPrimary ? '' : `<div class="grid-2 mt-2">${employerScopes.map(s => `<label><input type="checkbox" class="employer-scope" data-user="${u._id}" value="${s}" ${(u.employerPermissions||[]).includes(s)?'checked':''}> ${s}</label>`).join('')}</div><button class="btn btn-secondary mt-2" onclick="pageGovernance.saveScopes('${u._id}')">Save access</button>`}</div></div>`).join('');
        } catch (err) { const box = document.getElementById('co-employers'); if (box) box.innerHTML = ui.errorState(err.message); }
    }
    renderProfitShares(data) {
        const box = document.getElementById('gov-profit-share'); if (!box) return;
        const owners = data.shareholders || [];
        if (!owners.length) { box.innerHTML = '<p class="text-muted">Add shareholders and save ownership to see monthly estimates.</p>'; return; }
        this.profitShareData = data;
        box.innerHTML = `<div class="form-group"><label for="gov-profit-owner">Shareholder</label><select id="gov-profit-owner" onchange="pageGovernance.renderSelectedProfitShares()">${owners.map((owner, i) => `<option value="${i}">${utils.escapeHtml(owner.name)} (${Number(owner.ownershipPercent).toFixed(2)}%)</option>`).join('')}</select></div><div id="gov-profit-table"></div><small class="text-muted">${utils.escapeHtml(data.basis || '')}</small>`;
        this.renderSelectedProfitShares();
    }
    renderSelectedProfitShares() {
        const box = document.getElementById('gov-profit-table'); if (!box || !this.profitShareData) return;
        const selected = this.profitShareData.shareholders[Number(document.getElementById('gov-profit-owner')?.value || 0)];
        const shares = new Map((selected?.monthly || []).map(row => [row.month, row.estimatedGrossProfitShare]));
        const currency = `${this.profitShareData.currency || 'XAF'} `;
        box.innerHTML = `<div class="table-container"><table><thead><tr><th>Month</th><th>Company gross profit</th><th>Estimated ${utils.escapeHtml(selected?.name || 'shareholder')} share</th></tr></thead><tbody>${this.profitShareData.months.map(row => `<tr><td>${utils.escapeHtml(row.month)}</td><td>${ui.formatCurrency(row.grossProfit, currency)}</td><td>${ui.formatCurrency(shares.get(row.month) || 0, currency)}</td></tr>`).join('')}</tbody></table></div>`;
    }
    addShareholder(value = {}) { this.shareholders = this.shareholders || []; this.shareholders.push({ name: '', email: '', shares: 0, ownershipPercent: 0, votingPercent: 0, ...value }); this.renderShareholders(); }
    renderInvitations(invitations) {
        const box = document.getElementById('gov-invitations'); if (!box) return;
        this.invitations = invitations;
        box.innerHTML = invitations.length ? `<div class="table-container"><table><thead><tr><th>Email</th><th>Proposed ownership</th><th>Status</th><th>Expires</th><th>Actions</th></tr></thead><tbody>${invitations.map((item, i) => `<tr><td>${utils.escapeHtml(item.email)}</td><td>${Number(item.proposed?.ownershipPercent || 0).toFixed(2)}%</td><td>${ui.statusBadge(item.status)}</td><td>${item.expiresAt ? ui.formatDate(item.expiresAt) : '—'}</td><td>${item.status === 'pending' ? `<button class="btn btn-sm btn-secondary" onclick="pageGovernance.resendInvite(${i})">Resend</button> <button class="btn btn-sm btn-danger" onclick="pageGovernance.revokeInvite(${i})">Revoke</button>` : item.status === 'completed' ? `Signed ${item.completedAt ? ui.formatDate(item.completedAt) : ''}` : '—'}</td></tr>`).join('')}</tbody></table></div>` : '<p class="text-muted">No email invitations yet.</p>';
    }
    showInvite() {
        const content = `<div class="grid-2 gap-3"><label>Email *<input id="gov-invite-email" type="email" required></label><label>Shares<input id="gov-invite-shares" type="number" min="0" step="1" value="0"></label><label>Ownership (%) *<input id="gov-invite-ownership" type="number" min="0" max="100" step="0.01" required></label><label>Voting rights (%)<input id="gov-invite-voting" type="number" min="0" max="100" step="0.01" value="0"></label></div><p class="text-secondary">This reserves the entered ownership while pending. The link expires after seven days.</p>`;
        ui.showModal('Invite shareholder', content, `<button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button><button class="btn btn-primary" onclick="pageGovernance.sendInvite()">Send invitation</button>`);
    }
    async sendInvite() {
        const data = { email: document.getElementById('gov-invite-email').value.trim(), shares: Number(document.getElementById('gov-invite-shares').value || 0), ownershipPercent: Number(document.getElementById('gov-invite-ownership').value), votingPercent: Number(document.getElementById('gov-invite-voting').value || 0) };
        try { const result = await api.post('/shareholder-invitations', data); ui.closeModal(); ui.showToast(result.developmentMode ? 'warning' : 'success', result.developmentMode ? 'Email not sent' : 'Invitation sent', result.message); await this.load(); }
        catch (err) { ui.showToast('error', 'Could not invite shareholder', err.message); }
    }
    async resendInvite(index) { const invite = this.invitations[index]; if (!invite) return; try { const result = await api.post(`/shareholder-invitations/${invite._id}/resend`, {}); ui.showToast(result.developmentMode ? 'warning' : 'success', result.developmentMode ? 'Email not sent' : 'Invitation sent', result.message); await this.load(); } catch (err) { ui.showToast('error', 'Could not resend invitation', err.message); } }
    async revokeInvite(index) { const invite = this.invitations[index]; if (!invite || !confirm(`Revoke the invitation for ${invite.email}?`)) return; try { await api.del(`/shareholder-invitations/${invite._id}`); ui.showToast('success', 'Invitation revoked', 'The link can no longer be used.'); await this.load(); } catch (err) { ui.showToast('error', 'Could not revoke invitation', err.message); } }
    renderShareholders() {
        const box = document.getElementById('gov-shareholders'); if (!box) return;
        box.innerHTML = (this.shareholders || []).map((s, index) => `<div class="card mb-2 shareholder-row" data-index="${index}"><div class="card-body"><div class="grid-2 gap-2"><label>Name *<input class="shareholder-name" maxlength="120" value="${utils.escapeHtml(s.name)}" required></label><label>Email (optional)<input class="shareholder-email" type="email" maxlength="160" value="${utils.escapeHtml(s.email)}"></label><label>Number of shares<input class="shareholder-shares" type="number" min="0" step="1" value="${Number(s.shares || 0)}"></label><label>Ownership (%)<input class="shareholder-ownership" type="number" min="0" max="100" step="0.01" value="${Number(s.ownershipPercent || 0)}"></label><label>Voting rights (%)<input class="shareholder-voting" type="number" min="0" max="100" step="0.01" value="${Number(s.votingPercent || 0)}"></label></div><button class="btn btn-sm btn-danger mt-2" onclick="pageGovernance.removeShareholder(${index})">Remove shareholder</button></div></div>`).join('') || '<p class="text-muted">No shareholders added. Use “Add shareholder” to enter an owner.</p>';
        box.querySelectorAll('.shareholder-row').forEach((row, index) => { const owner = this.shareholders[index]; if (!owner?.signedAt) return; const note = document.createElement('p'); note.className = 'text-success'; note.textContent = `Passkey signature verified ${new Date(owner.signedAt).toLocaleString()} · ${owner.phone || ''} · ${owner.address || ''}`; row.querySelector('.card-body')?.prepend(note); });
        box.querySelectorAll('input').forEach(input => input.addEventListener('input', () => this.updateOwnershipSummary()));
        this.updateOwnershipSummary();
    }
    removeShareholder(index) { this.shareholders.splice(index, 1); this.renderShareholders(); }
    readShareholders() {
        return [...document.querySelectorAll('#gov-shareholders .shareholder-row')].map(row => ({
            name: row.querySelector('.shareholder-name').value.trim(), email: row.querySelector('.shareholder-email').value.trim(),
            shares: Number(row.querySelector('.shareholder-shares').value || 0), ownershipPercent: Number(row.querySelector('.shareholder-ownership').value || 0),
            votingPercent: Number(row.querySelector('.shareholder-voting').value || 0)
        }));
    }
    updateOwnershipSummary() {
        const summary = document.getElementById('gov-ownership-summary'); if (!summary) return;
        const total = this.readShareholders().reduce((sum, s) => sum + (Number.isFinite(s.ownershipPercent) ? s.ownershipPercent : 0), 0);
        summary.textContent = `Total ownership entered: ${total.toFixed(2)}%${total > 100.01 ? ' — reduce the percentages so the total does not exceed 100%.' : ''}`;
        summary.classList.toggle('text-danger', total > 100.01);
    }
    async saveGovernance() {
        const shareholders = this.readShareholders();
        if (shareholders.some(s => !s.name || s.shares < 0 || s.ownershipPercent < 0 || s.ownershipPercent > 100 || s.votingPercent < 0 || s.votingPercent > 100)) { ui.showToast('warning','Check shareholder details','Each shareholder needs a name and valid shares and percentages'); return; }
        const ownershipTotal = shareholders.reduce((total, s) => total + s.ownershipPercent, 0);
        if (ownershipTotal > 100.01) { ui.showToast('warning','Ownership exceeds 100%','Correct the ownership percentages before saving'); return; }
        try { await api.put('/company/governance', { structure: document.getElementById('gov-structure').value, shareholders }); ui.showToast('success','Saved','Company ownership updated'); }
        catch (err) { ui.showToast('error','Could not save governance',err.message); }
    }
    async saveScopes(id) {
        try { const permissions = Array.from(document.querySelectorAll(`.employer-scope[data-user="${id}"]:checked`)).map(x=>x.value); await api.put(`/company/employers/${id}/permissions`,{permissions}); ui.showToast('success','Saved','Co-employer access updated'); }
        catch (err) { ui.showToast('error','Could not save access',err.message); }
    }
}
const pageGovernance = new GovernancePage();
