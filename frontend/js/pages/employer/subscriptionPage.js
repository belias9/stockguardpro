class SubscriptionPage {
    constructor() { this.subscription = null; this.plans = []; this.payments = []; this.currency = 'XAF'; this.planIndex = 0; }

    async render(container) {
        container.innerHTML = `<style>.subscription-carousel{display:flex;align-items:center;justify-content:center;gap:16px;min-height:360px}.subscription-plan-card{width:min(620px,100%);border:1px solid var(--border-color,#dfe5ee);border-radius:16px;padding:24px;background:linear-gradient(145deg,#fff,#f7faff);box-shadow:0 10px 30px #15243b14}.subscription-plan-top{display:flex;justify-content:space-between;align-items:flex-start;gap:12px}.subscription-plan-top h2{margin:0}.subscription-price-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:22px 0}.subscription-price-grid>div{padding:16px;border-radius:12px;background:#eef4ff}.subscription-price-grid span{display:block;color:#68778b;font-size:.85rem}.subscription-price-grid strong{display:block;margin-top:6px;font-size:1.25rem}.subscription-feature-list{line-height:2}.subscription-carousel-dots{text-align:center;margin-top:12px}.subscription-carousel-dots button{width:10px;height:10px;border:0;border-radius:50%;background:#cbd5e1;margin:4px;cursor:pointer}.subscription-carousel-dots button.active{background:#165dca;transform:scale(1.3)}@media(max-width:600px){.subscription-carousel{gap:5px}.subscription-carousel>.btn{padding:8px}.subscription-plan-card{padding:16px}}</style><div class="card mb-4"><div class="card-header"><h3><i class="fas fa-credit-card"></i> Subscription</h3></div><div class="card-body"><div id="subscription-current">${ui.loader()}</div></div></div>
            <div class="card mb-4"><div class="card-header flex justify-between items-center"><h3>Available plans and pricing</h3><label>Currency <select id="subscription-currency" onchange="pageSubscription.changeCurrency(this.value)"><option>XAF</option><option>XOF</option><option>USD</option></select></label></div><div class="card-body"><div id="subscription-plans">${ui.loader()}</div></div></div>
            <div class="card mb-4"><div class="card-header"><h3>Submit a platform payment reference</h3></div><div class="card-body" id="subscription-payment-form"></div></div>
            <div class="card"><div class="card-header"><h3>Platform payment history</h3></div><div class="card-body"><div id="subscription-history">${ui.loader()}</div></div></div>`;
        try {
            const [current, plans, payments] = await Promise.all([subscriptionApi.current(), subscriptionApi.plans(), subscriptionApi.payments()]);
            this.subscription = current.subscription; this.mobileMoneyUssdCode = current.mobileMoneyUssdCode || '*126#'; this.plans = plans.plans || []; this.payments = payments.payments || [];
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
        this.planIndex = Math.min(this.planIndex, this.plans.length - 1);
        const plan = this.plans[this.planIndex];
        const prices = plan.prices?.[this.currency] || {};
        const featureList = (plan.features || []).map(feature => `<span class="badge badge-success mr-1 mb-1">${utils.escapeHtml(feature)}</span>`).join('');
        const limits = plan.limits ? Object.entries(plan.limits).map(([key,value]) => `<li><strong>${utils.escapeHtml(key)}:</strong> ${utils.escapeHtml(value)}</li>`).join('') : '';
        const isCurrent = String(this.subscription?.plan?._id || this.subscription?.plan) === String(plan._id);
        area.innerHTML = `<div class="subscription-carousel"><button class="btn btn-secondary" type="button" aria-label="Previous plan" onclick="pageSubscription.previousPlan()"><i class="fas fa-chevron-left"></i></button><article class="subscription-plan-card"><div class="subscription-plan-top"><div><p class="text-secondary mb-1">Plan ${this.planIndex + 1} of ${this.plans.length}</p><h2>${utils.escapeHtml(plan.name)}</h2></div>${isCurrent ? '<span class="badge badge-success">Current plan</span>' : ''}</div><div class="subscription-price-grid"><div><span>Monthly</span><strong>${this.price(prices.monthly)}</strong><button class="btn btn-primary btn-sm mt-2" onclick="pageSubscription.startPayment('${plan._id}','monthly')">Pay monthly</button></div><div><span>Annual</span><strong>${this.price(prices.annual)}</strong><button class="btn btn-primary btn-sm mt-2" onclick="pageSubscription.startPayment('${plan._id}','annual')">Pay annually</button></div></div><h4>Included features</h4><div class="subscription-feature-list">${featureList || '<span class="text-secondary">No feature list configured</span>'}</div><h4>Limits</h4><ul>${limits || '<li class="text-secondary">No limits configured</li>'}</ul></article><button class="btn btn-secondary" type="button" aria-label="Next plan" onclick="pageSubscription.nextPlan()"><i class="fas fa-chevron-right"></i></button></div><div class="subscription-carousel-dots">${this.plans.map((item,index)=>`<button type="button" class="${index===this.planIndex?'active':''}" aria-label="Show ${utils.escapeHtml(item.name)}" onclick="pageSubscription.showPlan(${index})"></button>`).join('')}</div>`;
    }

    startPayment(planId, billingCycle) { this.selectedPlanId = planId; this.selectedBillingCycle = billingCycle; this.renderPaymentForm(); document.getElementById('subscription-payment-form')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); ui.showToast('info', 'Payment details opened', 'Choose a method, enter the reference, and submit for verification.'); }

    showPlan(index) { this.planIndex = Math.max(0, Math.min(this.plans.length - 1, Number(index) || 0)); this.renderPlans(); }
    previousPlan() { this.showPlan(this.planIndex - 1 < 0 ? this.plans.length - 1 : this.planIndex - 1); }
    nextPlan() { this.showPlan((this.planIndex + 1) % this.plans.length); }

    price(value) { return value === null || value === undefined ? 'Contact StockGuardPro' : `${Number(value).toLocaleString()} ${this.currency}`; }

    renderPaymentForm() {
        const area = document.getElementById('subscription-payment-form');
        if (CONFIG.FEATURES.PAYMENT !== true) { area.innerHTML = '<div class="status-badge pending"><i class="fas fa-pause-circle"></i> MTN Mobile Money and Orange Money subscription integration is awaiting sandbox configuration. No card, bank-transfer or manual payment methods are available.</div>'; return; }
        const selected = this.plans.find(p => String(p._id) === String(this.selectedPlanId)) || this.subscription?.plan || this.plans[0];
        if (!selected) { area.innerHTML = '<p>Choose an active plan to start payment.</p>'; return; }
        const cycle = this.selectedBillingCycle || this.subscription?.billingCycle || 'monthly';
        const price = selected?.prices?.[this.currency]?.[cycle];
        area.innerHTML = `<p>Selected plan: <strong>${utils.escapeHtml(selected?.name || 'Current plan')}</strong> · ${utils.escapeHtml(cycle)}. Payment remains pending until platform verification.</p><p><strong>Expected amount:</strong> ${this.price(price)}</p>
            <div class="grid-3 gap-3"><div class="form-group"><label>Mobile money provider</label><select id="subscription-provider"><option value="mtn_momo">MTN Mobile Money</option><option value="orange_money">Orange Money</option></select></div><div class="form-group"><label>Payer phone number *</label><input id="subscription-payer-phone" type="tel" placeholder="2376XXXXXXXX" required></div><div class="form-group"><label>Payment reference</label><input id="subscription-reference" maxlength="160" placeholder="Optional note"></div></div>
            <div class="form-group"><label>Evidence link (optional HTTPS URL)</label><input id="subscription-evidence" type="url" placeholder="https://…"></div>
            <button class="btn btn-primary" onclick="pageSubscription.submitPayment()"><i class="fas fa-paper-plane"></i> Submit MTN/Orange payment</button>`;
    }

    async submitPayment() {
        const selected = this.plans.find(p => String(p._id) === String(this.selectedPlanId)) || this.subscription?.plan || this.plans[0];
        if (!selected) return ui.showToast('warning','Choose a plan','Select a plan before submitting payment.');
        const cycle = this.selectedBillingCycle || this.subscription?.billingCycle || 'monthly';
        const price = selected?.prices?.[this.currency]?.[cycle];
        if (price === null || price === undefined) { ui.showToast('warning','Custom pricing','Contact StockGuardPro for your Enterprise price'); return; }
        const reference = document.getElementById('subscription-reference').value.trim();
        const evidenceUrl = document.getElementById('subscription-evidence').value.trim();
        if (!reference) { ui.showToast('warning','Reference required','Enter your payment reference'); return; }
        if (evidenceUrl && !/^https:\/\//i.test(evidenceUrl)) { ui.showToast('warning','Invalid evidence link','Evidence links must use HTTPS'); return; }
        try {
            const payerPhone = document.getElementById('subscription-payer-phone').value.trim();
            if (!payerPhone) { ui.showToast('warning','Phone required','Enter the MTN or Orange payer phone number'); return; }
            const submitted = await subscriptionApi.requestPayment({ planId: selected?._id, billingCycle: cycle, amount: Number(price), currency: this.currency, method: 'mobile_money', provider: document.getElementById('subscription-provider').value, payerPhone, reference: reference || 'Mobile money subscription payment', evidenceUrl: evidenceUrl || undefined });
            const providerLabel = document.getElementById('subscription-provider').value === 'orange_money' ? 'Orange Money' : 'MTN Mobile Money';
            ui.showToast('success','Payment requested',`Approve the payment on the ${providerLabel} phone. StockGuardPro will check the result.`);
            if (submitted.payment?._id) this.pollPaymentStatus(submitted.payment._id);
            const payments = await subscriptionApi.payments(); this.payments = payments.payments || []; this.renderHistory();
        } catch (error) { ui.showToast('error','Payment request failed',error.message); }
    }

    async pollPaymentStatus(id) { for (let attempt = 0; attempt < 12; attempt += 1) { await new Promise(resolve => setTimeout(resolve, 5000)); try { const result = await subscriptionApi.paymentStatus(id); if (result.status === 'verified' || result.status === 'failed') { ui.showToast(result.status === 'verified' ? 'success' : 'error', result.status === 'verified' ? 'Payment confirmed' : 'Payment failed', result.status === 'verified' ? 'Your subscription is now active.' : 'The mobile-money payment was not completed.'); await this.render(this.container); return; } } catch (_) {} } }

    renderHistory() {
        const target = document.getElementById('subscription-history');
        if (!this.payments.length) { target.innerHTML = '<p>No platform payment requests yet.</p>'; return; }
        target.innerHTML = ui.generateTable([{ key: 'createdAt', label: 'Date', format: value => ui.formatDate(value) }, { key: 'amount', label: 'Amount', format: (value,row) => `${Number(value).toLocaleString()} ${utils.escapeHtml(row.currency)}` }, { key: 'method', label: 'Method' }, { key: 'reference', label: 'Reference' }, { key: 'status', label: 'Status', format: value => ui.statusBadge(value) }, { key: 'rejectionReason', label: 'Review note', format: value => value || '-' }], this.payments, {});
    }
}
const pageSubscription = new SubscriptionPage();
window.pageSubscription = pageSubscription;
