class UIManager {
    _ensure() {
        this.toastContainer = this.toastContainer || document.getElementById('toast-container');
        this.modalContainer = this.modalContainer || document.getElementById('modal-container');
        this.modalContent = this.modalContent || document.getElementById('modal-content');
    }

    showToast(type, title, message, duration = 4000) {
        this._ensure();
        title = window.i18n?.translateText(title) || title;
        message = window.i18n?.translateText(message) || message;
        const toast = document.createElement('div');
        toast.className = `toast ${type}`;
        const icons = { success: 'fa-check-circle', error: 'fa-exclamation-circle', warning: 'fa-exclamation-triangle', info: 'fa-info-circle' };
        toast.innerHTML = `
            <i class="fas ${icons[type] || icons.info}"></i>
            <div class="toast-content">
                <div class="toast-title">${title}</div>
                <div class="toast-message">${message}</div>
            </div>
            <button class="toast-close" onclick="this.parentElement.remove()"><i class="fas fa-times"></i></button>
        `;
        this.toastContainer.appendChild(toast);
        setTimeout(() => { if (toast.parentElement) toast.remove(); }, duration);
    }

    showModal(title, content, footer = '') {
        this._ensure();
        title = window.i18n?.translateText(title) || title;
        this.modalContent.innerHTML = `
            <div class="modal-header">
                <h3>${title}</h3>
                <button class="modal-close" onclick="ui.closeModal()"><i class="fas fa-times"></i></button>
            </div>
            <div class="modal-body">${content}</div>
            ${footer ? `<div class="modal-footer">${footer}</div>` : ''}
        `;
        this.modalContainer.classList.remove('hidden');
        document.body.style.overflow = 'hidden';
        window.i18n?.translateVisibleText(this.modalContent);
    }

    closeModal() {
        this._ensure();
        this.modalContainer.classList.add('hidden');
        document.body.style.overflow = '';
    }

    confirm(title, message, onConfirm) {
        title = window.i18n?.translateText(title) || title;
        message = window.i18n?.translateText(message) || message;
        const content = `<p>${message}</p>`;
        const footer = `
            <button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button>
            <button class="btn btn-danger" id="confirm-btn">Confirm</button>
        `;
        this.showModal(title, content, footer);
        document.getElementById('confirm-btn').addEventListener('click', () => {
            this.closeModal();
            onConfirm();
        });
    }

    formatCurrency(amount, currency = 'XAF ') {
        if (amount === null || amount === undefined) return '-';
        const locale = window.i18n?.language === 'fr' ? 'fr-FR' : 'en-US';
        return `${currency}${parseFloat(amount).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    }

    formatDate(d, format = 'short') {
        if (!d) return '-';
        const date = new Date(d);
        const locale = window.i18n?.language === 'fr' ? 'fr-FR' : 'en-GB';
        if (format === 'short') return date.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });
        if (format === 'long') return date.toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
        if (format === 'time') return date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
        return date.toLocaleDateString(locale);
    }

    statusBadge(status) {
        const map = {
            pending: { c: 'pending', l: 'Pending' },
            approved: { c: 'approved', l: 'Approved' },
            rejected: { c: 'rejected', l: 'Rejected' },
            completed: { c: 'completed', l: 'Completed' },
            cancelled: { c: 'rejected', l: 'Cancelled' },
            present: { c: 'present', l: 'Present' },
            absent: { c: 'absent', l: 'Absent' },
            late: { c: 'late', l: 'Late' },
            paid: { c: 'paid', l: 'Paid' },
            draft: { c: 'pending', l: 'Draft' },
            finalized: { c: 'completed', l: 'Finalized' }
        };
        const m = map[status] || { c: 'pending', l: status };
        return `<span class="status-badge ${m.c}">${window.i18n?.translateText(m.l) || m.l}</span>`;
    }

    loader() {
        return `<div class="text-center p-5"><div class="loading-spinner"></div><p class="text-muted mt-3">${window.i18n?.t('Loading...') || 'Loading...'}</p></div>`;
    }

    errorState(msg) {
        return `<div class="text-center p-5"><i class="fas fa-exclamation-circle fa-3x text-danger mb-3"></i><p class="text-danger">${window.i18n?.translateText(msg) || msg}</p></div>`;
    }

    emptyState(msg, icon = 'fa-inbox') {
        return `<div class="text-center p-5"><i class="fas ${icon} fa-3x text-muted mb-3"></i><p class="text-muted">${window.i18n?.translateText(msg) || msg}</p></div>`;
    }

    generateTable(headers, rows, options = {}) {
        const { actions = [], emptyMessage = 'No data' } = options;
        if (!rows || rows.length === 0) return `<div class="text-center p-5 text-muted">${emptyMessage}</div>`;
        let html = `<div class="table-container"><table><thead><tr>`;
        headers.forEach(h => html += `<th>${h.label}</th>`);
        if (actions.length > 0) html += '<th>Actions</th>';
        html += '</tr></thead><tbody>';
        rows.forEach((row, i) => {
            html += '<tr>';
            headers.forEach(h => {
                const v = h.format ? h.format(row[h.key], row, i) : (row[h.key] ?? '-');
                html += `<td>${v}</td>`;
            });
            if (actions.length > 0) {
                html += '<td><div class="flex gap-1">';
                actions.forEach(a => {
                    if (a.condition && !a.condition(row)) return;
                    html += `<button class="btn btn-icon ${a.class || ''}" onclick="${a.handler}(${i})" title="${a.title}"><i class="fas ${a.icon}"></i></button>`;
                });
                html += '</div></td>';
            }
            html += '</tr>';
        });
        return html + '</tbody></table></div>';
    }

    renderSidebar(menu) {
        const html = menu.map(section => `
            <div class="nav-section">
                <p class="nav-label">${section.label}</p>
                ${section.items.map(item => `
                    <a href="#${item.page}" class="nav-link" data-page="${item.page}">
                        <i class="fas ${item.icon}"></i>
                        <span>${item.label}<span class="badge nav-notification-badge hidden" style="display:inline-flex;align-items:center;justify-content:center;min-width:1.2rem;height:1.2rem;margin-left:.45rem;padding:0 .25rem;border-radius:999px;background:#ef4444;color:#fff;font-size:.7rem;font-weight:700;line-height:1" data-notification-page="${item.page}"></span></span>
                    </a>
                `).join('')}
            </div>
        `).join('');
        const slot = document.getElementById('sidebar-menu');
        if (slot) slot.innerHTML = html;
    }

    toggleSidebar() {
        const sb = document.getElementById('sidebar');
        if (!sb) return;
        if (window.matchMedia('(max-width: 1024px)').matches) {
            sb.classList.remove('collapsed');
            const willOpen = !sb.classList.contains('open');
            sb.classList.toggle('open', willOpen);
            document.getElementById('sidebar-toggle')?.setAttribute('aria-expanded', String(willOpen));
            if (willOpen) {
                let backdrop = document.getElementById('sidebar-backdrop');
                if (!backdrop) {
                    backdrop = document.createElement('button');
                    backdrop.type = 'button';
                    backdrop.id = 'sidebar-backdrop';
                    backdrop.className = 'sidebar-backdrop';
                    backdrop.setAttribute('aria-label', 'Close navigation menu');
                    backdrop.addEventListener('click', () => this.closeMobileSidebar());
                    document.body.appendChild(backdrop);
                }
            } else this.closeMobileSidebar();
            return;
        }
        sb.classList.toggle('collapsed');
        localStorage.setItem('sidebar_collapsed', sb.classList.contains('collapsed'));
    }

    closeMobileSidebar() {
        document.getElementById('sidebar')?.classList.remove('open');
        document.getElementById('sidebar-backdrop')?.remove();
        document.getElementById('sidebar-toggle')?.setAttribute('aria-expanded', 'false');
    }

    initSidebar() {
        const sb = document.getElementById('sidebar');
        if (!sb) return;
        const applyViewport = () => {
            if (window.matchMedia('(max-width: 1024px)').matches) {
                sb.classList.remove('collapsed');
                this.closeMobileSidebar();
            } else {
                this.closeMobileSidebar();
                sb.classList.toggle('collapsed', localStorage.getItem('sidebar_collapsed') === 'true');
            }
        };
        applyViewport();
        if (!this._sidebarResizeBound) {
            window.addEventListener('resize', applyViewport);
            this._sidebarResizeBound = true;
        }
    }
}

const ui = new UIManager();

document.addEventListener('click', (e) => { if (e.target.classList.contains('modal-overlay')) ui.closeModal(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') ui.closeModal(); });
