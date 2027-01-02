class ReceiptServicePage {
    constructor({ unservedOnly = false } = {}) {
        this.unservedOnly = unservedOnly;
        this.receipts = [];
        this.date = '';
    }

    async render(container) {
        this.date = new Date().toISOString().slice(0, 10);
        const title = this.unservedOnly ? 'Unserved Receipts' : 'Receipt Serving';
        container.innerHTML = `<div class="card"><div class="card-header"><h3><i class="fas fa-concierge-bell"></i> ${title}</h3><div class="form-group"><label for="receipt-service-date">Date</label><input id="receipt-service-date" type="date" value="${this.date}" onchange="${this.unservedOnly ? 'pageUnservedReceipts' : 'pageReceiptService'}.load(this.value)"></div></div><div class="card-body"><p class="text-secondary">The receipt creator assigns or changes the server. The assigned server records the pickup person and marks the receipt served.</p><div id="receipt-service-list">${ui.loader()}</div></div></div>`;
        await this.load(this.date);
    }

    async load(date) {
        this.date = date || document.getElementById('receipt-service-date')?.value || this.date;
        const target = document.getElementById('receipt-service-list');
        if (!target) return;
        target.innerHTML = ui.loader();
        try {
            const result = await receiptsApi.serviceQueue({ date: this.date, unservedOnly: this.unservedOnly });
            this.receipts = result.receipts || [];
            target.innerHTML = this.receipts.length ? this.receipts.map(receipt => this.renderReceipt(receipt)).join('') : ui.emptyState(this.unservedOnly ? 'No unserved receipts for this date.' : 'No receipts for this date.', 'fa-receipt');
        } catch (error) { target.innerHTML = ui.errorState(error.message); }
    }

    renderReceipt(receipt) {
        const workflow = receipt.serviceWorkflow || {};
        const pickup = receipt.pickupWorkflow || {};
        const items = (receipt.items || []).map(item => `<li>${utils.escapeHtml(item.itemName)} · ${Number(item.quantity || 0)} ${utils.escapeHtml(item.unit || '')}${item.originWarehouseName ? ` · ${utils.escapeHtml(item.originWarehouseName)}` : ''}</li>`).join('');
        const actions = [
            receipt.permissions?.canAssign ? `<button class="btn btn-secondary btn-sm" onclick="${this.unservedOnly ? 'pageUnservedReceipts' : 'pageReceiptService'}.assign('${receipt._id}')"><i class="fas fa-user-plus"></i> Assign server</button>` : '',
            receipt.permissions?.canMarkServed ? `<button class="btn btn-primary btn-sm" onclick="${this.unservedOnly ? 'pageUnservedReceipts' : 'pageReceiptService'}.markServed('${receipt._id}')"><i class="fas fa-check"></i> Mark served</button>` : ''
        ].filter(Boolean).join(' ');
        const serviceLabel = workflow.status === 'untracked' ? 'Not tracked (older receipt)' : workflow.status === 'served' ? `Served by ${utils.escapeHtml(workflow.servedByName || 'employee')}` : workflow.assignedToName ? `Assigned to ${utils.escapeHtml(workflow.assignedToName)}` : 'Awaiting assignment';
        const pickupLabel = pickup.required ? pickup.status === 'collected' ? `Collected by ${utils.escapeHtml(pickup.collectedByName || 'recorded collector')}` : 'Waiting for warehouse pickup' : 'No warehouse pickup needed';
        return `<article class="card mb-3"><div class="card-header"><div><h4>${utils.escapeHtml(receipt.receiptId)}</h4><small class="text-muted">${ui.formatDate(receipt.createdAt)} · ${utils.escapeHtml(receipt.branch?.name || 'Branch')} · ${utils.escapeHtml(receipt.storeLocation || '')}</small></div><span class="status-badge ${workflow.status === 'served' ? 'completed' : workflow.status === 'untracked' ? 'warning' : 'pending'}">${utils.escapeHtml(serviceLabel)}</span></div><div class="card-body"><p><strong>Receipt made by:</strong> ${utils.escapeHtml(receipt.soldByName || 'Unknown')}</p><p><strong>Receipt status:</strong> ${ui.statusBadge(receipt.status)} · <strong>Payment:</strong> ${ui.statusBadge(receipt.paymentStatus)}</p><div><strong>Items</strong><ul class="mt-1">${items || '<li>Item details unavailable</li>'}</ul></div><p class="mt-2"><strong>Warehouse pickup:</strong> ${pickupLabel}${pickup.recordedByName ? ` · recorded by ${utils.escapeHtml(pickup.recordedByName)}` : ''}</p>${actions ? `<div class="flex gap-2 mt-3" style="flex-wrap:wrap">${actions}</div>` : ''}</div></article>`;
    }

    async assign(receiptId) {
        try {
            const { users = [] } = await receiptsApi.eligibleServers(receiptId);
            if (!users.length) return ui.showToast('info', 'No eligible employees', 'There are no active non-manager employees in this receipt branch.');
            const options = users.map(user => `<option value="${user._id}">${utils.escapeHtml(`${user.firstName} ${user.lastName}`)}${user.employeeId ? ` · ${utils.escapeHtml(user.employeeId)}` : ''}</option>`).join('');
            const page = this.unservedOnly ? 'pageUnservedReceipts' : 'pageReceiptService';
            ui.showModal('Assign receipt server', `<p class="text-secondary">Choose an active employee in this branch. Managers cannot be assigned as servers.</p><div class="form-group"><label for="receipt-server-select">Employee</label><select id="receipt-server-select">${options}</select></div>`, `<button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button><button class="btn btn-primary" onclick="${page}.saveAssignment('${receiptId}')">Assign</button>`);
        } catch (error) { ui.showToast('error', 'Could not load employees', error.message); }
    }

    async saveAssignment(receiptId) {
        try {
            const employeeId = document.getElementById('receipt-server-select')?.value;
            await receiptsApi.assignServer(receiptId, employeeId);
            ui.closeModal();
            ui.showToast('success', 'Receipt assigned', 'The selected employee was notified.');
            await this.load();
        } catch (error) { ui.showToast('error', 'Could not assign receipt', error.message); }
    }

    recordPickup(receiptId) {
        const page = this.unservedOnly ? 'pageUnservedReceipts' : 'pageReceiptService';
        ui.showModal('Record warehouse pickup', '<p>Enter the name of the person who collected the warehouse items.</p><div class="form-group"><label for="receipt-collector-name">Collector name</label><input id="receipt-collector-name" maxlength="120" required></div>', `<button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button><button class="btn btn-primary" onclick="${page}.savePickup('${receiptId}')">Record pickup</button>`);
    }

    async savePickup(receiptId) {
        const name = document.getElementById('receipt-collector-name')?.value.trim();
        if (!name || name.length < 2) return ui.showToast('warning', 'Collector name required', 'Enter at least two characters.');
        try {
            await receiptsApi.recordPickup(receiptId, name);
            ui.closeModal();
            ui.showToast('success', 'Pickup recorded', `Collected by ${name}.`);
            await this.load();
        } catch (error) { ui.showToast('error', 'Could not record pickup', error.message); }
    }

    async markServed(receiptId) {
        const receipt = this.receipts.find(item => String(item._id) === String(receiptId));
        if (!receipt) return;
        ui.showModal('Mark receipt served', `<p>Enter the person who picked up the receipt items.</p><div class="form-group"><label for="receipt-picker-name">Pickup person</label><input id="receipt-picker-name" maxlength="120" value="Client" required></div>`, `<button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button><button class="btn btn-primary" onclick="${this.unservedOnly ? 'pageUnservedReceipts' : 'pageReceiptService'}.confirmServed('${receiptId}')">Mark served</button>`);
    }
    async confirmServed(receiptId) {
        const receipt = this.receipts.find(item => String(item._id) === String(receiptId));
        if (!receipt) return;
        const name = document.getElementById('receipt-picker-name')?.value.trim() || 'Client';
        try {
                await receiptsApi.markServed(receiptId, name);
                ui.closeModal();
                ui.showToast('success', 'Receipt served', `${receipt.receiptId} is now marked served.`);
                await this.load();
        } catch (error) { ui.showToast('error', 'Could not mark receipt served', error.message); }
    }
}

const pageReceiptService = new ReceiptServicePage();
const pageUnservedReceipts = new ReceiptServicePage({ unservedOnly: true });
