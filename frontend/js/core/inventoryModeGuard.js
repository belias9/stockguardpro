const inventoryModeGuard = {
    async isLocked() {
        if (auth.user?.role === 'employer' || (auth.user?.activeRoles || []).includes('manager')) return false;
        try { const result = await inventoryModeApi.list({}); return (result.audits || []).some(audit => audit.status === 'in_progress'); }
        catch (_) { return false; }
    },
    wrap(html, locked) { return locked ? `<div style="filter:blur(5px);pointer-events:none;user-select:none" aria-hidden="true">${html}</div>` : html; },
    notice(locked) { return locked ? '<div class="status-badge pending mb-3"><i class="fas fa-eye-slash"></i> Inventory mode is active. Inventory information is hidden during counting. Sales, dispatch and transfers remain available.</div>' : ''; }
};
