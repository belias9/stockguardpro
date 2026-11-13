(() => {
    const tokenKey = 'sgp_platform_token';
    const profileKey = 'sgp_platform_admin';
    const localHost = ['localhost', '127.0.0.1'].includes(window.location.hostname);
    const apiRoot = `${localHost ? `${window.location.protocol}//${window.location.hostname}:5000` : window.location.origin}/api/platform`;
    let token = sessionStorage.getItem(tokenKey);
    let admin = JSON.parse(sessionStorage.getItem(profileKey) || 'null');
    let section = 'companies';
    let page = 1;
    const byId = id => document.getElementById(id);
    const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
    const money = (value, currency) => `${Number(value || 0).toLocaleString()} ${esc(currency || '')}`;
    const request = async (path, options = {}) => {
        const response = await fetch(`${apiRoot}${path}`, { ...options, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...options.headers } });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
        return data;
    };
    function logout() { token = null; admin = null; sessionStorage.removeItem(tokenKey); sessionStorage.removeItem(profileKey); byId('platform-login').classList.remove('hidden'); byId('platform-dashboard').classList.add('hidden'); }
    function renderLogin() { byId('platform-login').classList.remove('hidden'); byId('platform-dashboard').classList.add('hidden'); }
    async function login(event) {
        event.preventDefault(); byId('platform-login-error').textContent = '';
        try {
            const result = await request('/auth/login', { method: 'POST', body: JSON.stringify({ email: byId('platform-email').value.trim(), password: byId('platform-password').value }) });
            token = result.token; admin = result.admin; sessionStorage.setItem(tokenKey, token); sessionStorage.setItem(profileKey, JSON.stringify(admin)); byId('platform-password').value = ''; await showDashboard();
        } catch (error) { byId('platform-login-error').textContent = error.message; }
    }
    async function showDashboard() {
        byId('platform-login').classList.add('hidden'); byId('platform-dashboard').classList.remove('hidden'); byId('platform-welcome').textContent = `${admin?.name || 'Platform admin'} · ${admin?.role || ''}`;
        try {
            const { metrics = {} } = await request('/overview');
            byId('platform-overview').innerHTML = [['Registered companies', metrics.totalCompanies], ['Active companies', metrics.activeCompanies], ['Suspended', metrics.suspendedCompanies], ['On trial', metrics.trialCompanies], ['Expired subscriptions', metrics.expiredSubscriptions], ['Pending platform payments', metrics.pendingPayments], ['Active plans', metrics.activePlans]].map(([label, value]) => `<article class="platform-stat"><span>${esc(label)}</span><strong>${Number(value || 0).toLocaleString()}</strong></article>`).join('');
            await loadSection(section);
        } catch (error) { byId('platform-content').innerHTML = `<p class="platform-error">${esc(error.message)}</p>`; if (/authentication|token|unavailable/i.test(error.message)) logout(); }
    }
    async function loadSection(nextSection, nextPage = 1) {
        section = nextSection; page = nextPage; document.querySelectorAll('.platform-nav button').forEach(button => button.classList.toggle('active', button.dataset.section === section)); const content = byId('platform-content'); content.textContent = 'Loading…';
        try {
            if (section === 'companies') return renderCompanies(await request(`/companies?page=${page}&limit=25`));
            if (section === 'payments') { if (admin.role !== 'super_admin') throw new Error('Platform payments are restricted to Super Admin accounts'); return renderPayments(await request('/payments')); }
            return renderAudit(await request(`/audit?page=${page}&limit=50`));
        } catch (error) { content.innerHTML = `<p class="platform-error">${esc(error.message)}</p>`; }
    }
    function addPagination(result, listSection) {
        const pages = Number(result.pages || 1), currentPage = Number(result.page || 1); if (pages < 2) return;
        const footer = document.createElement('div'); footer.className = 'mt-3'; footer.innerHTML = `<button class="btn btn-secondary" ${currentPage <= 1 ? 'disabled' : ''}>Previous</button> <span>Page ${currentPage} of ${pages}</span> <button class="btn btn-secondary" ${currentPage >= pages ? 'disabled' : ''}>Next</button>`;
        const buttons = footer.querySelectorAll('button'); buttons[0].onclick = () => loadSection(listSection, currentPage - 1); buttons[1].onclick = () => loadSection(listSection, currentPage + 1); byId('platform-content').appendChild(footer);
    }
    function renderCompanies(result) {
        const rows = result.companies || [];
        byId('platform-content').innerHTML = `<h2>Companies</h2><p class="platform-muted">This view contains platform access and subscription metadata. It does not expose company transactions or financial reports.</p><div style="overflow:auto"><table class="platform-table"><thead><tr><th>Company</th><th>Registered</th><th>Onboarding</th><th>Subscription</th><th>Access</th><th>Action</th></tr></thead><tbody>${rows.map(c => { const s = c.subscription || {}; return `<tr><td><strong>${esc(c.name)}</strong><br>${esc(c.email || '')}<br>${esc(c.phone || '')}</td><td>${c.createdAt ? new Date(c.createdAt).toLocaleDateString() : '-'}</td><td>${c.isOnboarding ? 'In progress' : 'Complete'}</td><td>${esc(s.plan?.name || 'No plan')}<br>${esc(s.status || 'No subscription')}<br>${esc(s.currency || '')} ${esc(s.billingCycle || '')}</td><td>${c.isActive ? 'Active' : 'Suspended'}</td><td>${admin.role === 'super_admin' ? `<button class="btn btn-sm ${c.isActive ? 'btn-danger' : 'btn-primary'}" data-company="${esc(c._id)}" data-active="${c.isActive}">${c.isActive ? 'Suspend' : 'Reactivate'}</button>` : 'View only'}</td></tr>`; }).join('')}</tbody></table></div><p class="mt-3">${result.total || 0} companies</p>`;
        byId('platform-content').querySelectorAll('[data-company]').forEach(button => button.addEventListener('click', async () => {
            const suspend = button.dataset.active === 'true'; if (!window.confirm(`${suspend ? 'Suspend' : 'Reactivate'} platform access? Company data will be preserved.`)) return;
            try { await request(`/companies/${button.dataset.company}/status`, { method: 'PUT', body: JSON.stringify({ status: suspend ? 'suspended' : 'active' }) }); await showDashboard(); } catch (error) { window.alert(error.message); }
        })); addPagination(result, 'companies');
    }
    function renderPayments(result) {
        byId('platform-content').innerHTML = `<h2>Platform payments</h2><p class="platform-muted">Payments to StockGuardPro for subscriptions, separate from customer companies’ internal finances.</p><div style="overflow:auto"><table class="platform-table"><thead><tr><th>Company</th><th>Amount</th><th>Method</th><th>Reference</th><th>Status</th><th>Review</th></tr></thead><tbody>${(result.payments || []).map(p => `<tr><td>${esc(p.company?.name || 'Company')}</td><td>${money(p.amount, p.currency)}</td><td>${esc(p.method)}</td><td>${esc(p.reference)}</td><td>${esc(p.status)}</td><td>${p.status === 'pending' ? `<button class="btn btn-sm btn-primary" data-verify="${esc(p._id)}">Verify</button> <button class="btn btn-sm btn-danger" data-reject="${esc(p._id)}">Reject</button>` : '-'}</td></tr>`).join('')}</tbody></table></div>`;
        byId('platform-content').querySelectorAll('[data-verify]').forEach(b => b.onclick = () => reviewPayment(b.dataset.verify, 'verify')); byId('platform-content').querySelectorAll('[data-reject]').forEach(b => b.onclick = () => reviewPayment(b.dataset.reject, 'reject'));
    }
    async function reviewPayment(id, decision) {
        const reason = decision === 'reject' ? window.prompt('Reason for rejecting this platform payment:') : '';
        if (decision === 'reject' && !reason?.trim()) return; if (decision === 'verify' && !window.confirm('Verify this payment made to StockGuardPro?')) return;
        try { await request(`/payments/${id}/${decision}`, { method: 'POST', body: JSON.stringify({ reason: reason?.trim() || '' }) }); await showDashboard(); } catch (error) { window.alert(error.message); }
    }
    function renderAudit(result) {
        byId('platform-content').innerHTML = `<h2>Platform audit</h2><div style="overflow:auto"><table class="platform-table"><thead><tr><th>When</th><th>Action</th><th>Actor</th><th>Target</th><th>Metadata</th></tr></thead><tbody>${(result.events || []).map(e => `<tr><td>${e.createdAt ? new Date(e.createdAt).toLocaleString() : '-'}</td><td>${esc(e.action)}</td><td>${esc(e.actorRole)}</td><td>${esc(e.targetType)} ${esc(e.targetId)}</td><td><code>${esc(JSON.stringify(e.metadata || {}))}</code></td></tr>`).join('')}</tbody></table></div>`; addPagination(result, 'audit');
    }
    byId('platform-login-form').addEventListener('submit', login); byId('platform-logout').addEventListener('click', logout); document.querySelectorAll('.platform-nav button').forEach(button => button.addEventListener('click', () => loadSection(button.dataset.section)));
    if (token && admin) showDashboard(); else renderLogin();
})();
