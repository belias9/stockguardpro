class SubscriptionPage {
    constructor() { this.subscription = null; this.plans = []; this.payments = []; this.currency = 'XAF'; }

    async render(container) {
        container.innerHTML = `<div class="card mb-4"><div class="card-header"><h3><i class="fas fa-credit-card"></i> Subscription</h3></div><div class="card-body"><div id="subscription-current">${ui.loader()}</div></div></div>
            <div class="card mb-4"><div class="card-header flex justify-between items-center"><h3>Available plans and pricing</h3><label>Currency <select id="subscription-currency" onchange="pageSubscription.changeCurrency(this.value)"><option>XAF</option><option>XOF</option><option>USD</option></select></label></div><div class="card-body"><div id="subscription-plans" class="grid-2 gap-3">${ui.loader()}</div></div></div>
            <div class="card mb-4"><div class="card-header"><h3>Submit a platform payment reference</h3></div><div class="card-body" id="subscription-payment-form"></div></div>
            <div class="card"><div class="card-header"><h3>Platform payment history</h3></div><div class="card-body"><div id="subscription-history">${ui.loader()}</div></div></div>`;
        try {
            const [current, plans, payments] = await Promise.all([subscriptionApi.current(), subscriptionApi.plans(), subscriptionApi.payments()]);
            this.subscription = current.subscription; this.plans = plans.plans || []; this.payments = payments.payments || [];
            this.currency = this.subscription?.currency || 'XAF';
            document.getElementById('subscription-currency').value = this.currency;
            this.renderCurrent(); this.renderPlans(); this.renderPaymentForm(); this.renderHistory();
        } catch (error) { document.getElementById('subscription-current').innerHTML = ui.errorState(error.message); }
    }

    renderCurrent() {
        const s = this.subscription;
        const target = document.getElementById('subscription-current');
        if (!s) { target.innerHTML = '<p>No subscription is provisioned for this company yet. The platform administrator must assign or provision the initial subscription.</p>'; return; }
        const end = s.status === 'trial' ? s.trialEndsAt : s.expiresAt;
        const days = end ? Math.max(0, Math.ceil((new Date(end) - new Date()) / 86400000)) : null;
        target.innerHTML = `<div class="stats-grid"><div class="stat-card"><div class="stat-content"><div class="stat-label">Current plan</div><div class="stat-value">${utils.escapeHtml(s.plan?.name || 'Plan')}</div></div></div>
            <div class="stat-card"><div class="stat-content"><div class="stat-label">Status</div><div class="stat-value">${utils.escapeHtml(s.status)}</div></div></div>
            <div class="stat-card"><div class="stat-content"><div class="stat-label">Billing</div><div class="stat-value">${utils.escapeHtml(s.billingCycle)} · ${utils.escapeHtml(s.currency)}</div></div></div>
            <div class="stat-card"><div class="stat-content"><div class="stat-label">${s.status === 'trial' ? 'Trial ends' : 'Expires'}</div><div class="stat-value">${end ? ui.formatDate(end) : 'Not set'}${days !== null ? ` · ${days} days remaining` : ''}</div></div></div></div>
            <p class="text-secondary mt-3">Access policy: ${utils.escapeHtml(s.accessPolicy || 'full')}. Subscription expiry does not delete company records.</p>`;
    }

    changeCurrency(currency) { this.currency = ['XAF','XOF','USD'].includes(currency) ? currency : 'XAF'; this.renderPlans(); this.renderPaymentForm(); }

    renderPlans() {
        const area = document.getElementById('subscription-plans');
        if (!this.plans.length) { area.innerHTML = '<p>No active plans are configured.</p>'; return; }
        area.innerHTML = this.plans.map(plan => {
            const prices = plan.prices?.[this.currency] || {};
            const featureList = (plan.features || []).map(feature => `<li>${utils.escapeHtml(feature)}</li>`).join('');
            const limits = plan.limits ? Object.entries(plan.limits).map(([key,value]) => `<li>${utils.escapeHtml(key)}: ${utils.escapeHtml(value)}</li>`).join('') : '';
            const isCurrent = String(this.subscription?.plan?._id || this.subscription?.plan) === String(plan._id);
            return `<article class="card"><div class="card-header"><h4>${utils.escapeHtml(plan.name)} ${isCurrent ? '<span class="badge badge-success">Current plan</span>' : ''}</h4></div><div class="card-body"><p><strong>Monthly:</strong> ${this.price(prices.monthly)}</p><p><strong>Annual:</strong> ${this.price(prices.annual)}</p>${featureList || limits ? `<ul>${featureList}${limits}</ul>` : '<p class="text-secondary">Plan features and limits have not been configured.</p>'}</div></article>`;
        }).join('');
    }

    price(value) { return value === null || value === undefined ? 'Contact StockGuardPro' : `${Number(value).toLocaleString()} ${this.currency}`; }

    renderPaymentForm() {
        const area = document.getElementById('subscription-payment-form');
        if (!this.subscription) { area.innerHTML = '<p>Payment requests are unavailable until a subscription is provisioned.</p>'; return; }
        const price = this.subscription.plan?.prices?.[this.subscription.currency]?.[this.subscription.billingCycle];
        area.innerHTML = `<p>Request manual verification for the current plan. A submitted reference does not activate a subscription; a Super Admin must verify it.</p><p><strong>Expected amount:</strong> ${this.price(price)} (${utils.escapeHtml(this.subscription.billingCycle)})</p>
            <div class="grid-2 gap-3"><div class="form-group"><label>Payment method</label><select id="subscription-method"><option value="manual">Manual payment</option><option value="mobile_money">Mobile Money</option><option value="bank_transfer">Bank transfer</option><option value="card">Card</option></select></div><div class="form-group"><label>Payment reference *</label><input id="subscription-reference" maxlength="160" required></div></div>
            <div class="form-group"><label>Evidence link (optional HTTPS URL)</label><input id="subscription-evidence" type="url" placeholder="https://…"></div>
            <button class="btn btn-primary" onclick="pageSubscription.submitPayment()">Submit for verification</button>`;
    }

    async submitPayment() {
        if (!this.subscription) return;
        const price = this.subscription.plan?.prices?.[this.subscription.currency]?.[this.subscription.billingCycle];
        if (price === null || price === undefined) { ui.showToast('warning','Custom pricing','Contact StockGuardPro for your Enterprise price'); return; }
        const reference = document.getElementById('subscription-reference').value.trim();
        const evidenceUrl = document.getElementById('subscription-evidence').value.trim();
        if (!reference) { ui.showToast('warning','Reference required','Enter your payment reference'); return; }
        if (evidenceUrl && !/^https:\/\//i.test(evidenceUrl)) { ui.showToast('warning','Invalid evidence link','Evidence links must use HTTPS'); return; }
        try {
            await subscriptionApi.requestPayment({ amount: Number(price), currency: this.subscription.currency, method: document.getElementById('subscription-method').value, reference, evidenceUrl: evidenceUrl || undefined });
            ui.showToast('success','Submitted','Payment is pending platform verification');
            const payments = await subscriptionApi.payments(); this.payments = payments.payments || []; this.renderHistory();
        } catch (error) { ui.showToast('error','Payment request failed',error.message); }
    }

    renderHistory() {
        const target = document.getElementById('subscription-history');
        if (!this.payments.length) { target.innerHTML = '<p>No platform payment requests yet.</p>'; return; }
        target.innerHTML = ui.generateTable([{ key: 'createdAt', label: 'Date', format: value => ui.formatDate(value) }, { key: 'amount', label: 'Amount', format: (value,row) => `${Number(value).toLocaleString()} ${utils.escapeHtml(row.currency)}` }, { key: 'method', label: 'Method' }, { key: 'reference', label: 'Reference' }, { key: 'status', label: 'Status', format: value => ui.statusBadge(value) }, { key: 'rejectionReason', label: 'Review note', format: value => value || '-' }], this.payments, {});
    }
}
const pageSubscription = new SubscriptionPage();
