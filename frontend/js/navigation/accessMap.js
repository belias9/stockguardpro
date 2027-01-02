const access = {
    canAccess(page) {
        if (!auth.user) return false;
        if (page === 'ai' && !CONFIG.FEATURES.AI) return false;

        const { role } = auth.user;
        const activeRoles = auth.user.activeRoles || [];
        if (page === 'inventory' && inventoryModeGuard?.active && role !== 'employer' && activeRoles.includes('main_stock')) return false;
        const fn = activeRoles;
        const localLan = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(window.location.hostname);
        if (localLan && role !== 'employer' && ['attendance', 'salary', 'leave'].includes(page)) return false;

        if (auth.user.mustAcknowledgePolicies && page !== 'policies') return false;

        // Primary employer owns company-wide access. Other employer accounts
        // are limited by the scopes explicitly delegated by the primary owner.
        if (role === 'employer') {
            if (auth.selectedBranch && ['governance', 'subscription'].includes(page)) return false;
            if (auth.user.isPrimaryEmployer !== false) return true;
            const scopes = auth.user.employerPermissions || [];
            const required = {
            dashboard: 'analytics', tutorial: 'analytics', ai: 'analytics', inventory: 'inventory', 'inventory-mode': 'inventory', withdrawals: 'operations', 'manager-approvals': 'operations', sales: 'operations', cashier: 'operations', 'cashier-log': 'operations', 'stock-log': 'inventory', 'stock-ops': 'inventory', receipts: 'operations', 'receipt-service': 'operations', 'unserved-receipts': 'operations', 'low-stock': 'inventory', 'shop-buyer': 'operations', attendance: 'workforce', leave: 'workforce', salary: 'workforce', users: 'people', permissions: 'people', applicants: 'people', messages: 'communications', support: 'communications', customers: 'analytics', suppliers: 'accounting', audit: 'analytics', reports: 'analytics', 'end-of-day': 'analytics', settings: 'administration', policies: 'administration', accounting: 'accounting', stores: 'administration', archive: 'administration', subscription: 'administration', governance: 'governance'
            };
            return scopes.includes(required[page]);
        }

        // Shared pages (all employees)
        const shared = [
            'dashboard', 'ai', 'attendance', 'leave', 'salary', 'messages', 'support', 'tutorial',
            'browse-inventory', 'settings', 'policies', 'receipt-service'
        ];
        if (shared.includes(page)) return true;
        const grants = auth.user.delegatedPermissions || [];
        const has = (...keys) => grants.some(p => p.enabled && keys.includes(p.key));
        if (page === 'accounting') return fn.includes('accounting') || fn.includes('cashier') || has('accounting.view', 'accounting.company_view', 'accounting.loans_view', 'accounting.create', 'accounting.approve');

        // Function-specific pages
        const map = {
            'unserved-receipts': fn.includes('manager'),
            // Stock
            'stock-ops': fn.includes('stock') || fn.includes('main_stock') || fn.includes('manager') || auth.user.delegatedPermissions?.some(p=>p.enabled&&p.key==='inventory.adjust'),
            'inventory': fn.includes('stock') || fn.includes('main_stock') || fn.includes('manager') || auth.user.delegatedPermissions?.some(p=>p.enabled&&p.key==='inventory.adjust'),
            'stock-log': fn.includes('stock') || fn.includes('main_stock') || fn.includes('manager'),
            'counting': fn.includes('stock') || fn.includes('main_stock') || fn.includes('manager') || fn.includes('sales'),
            'low-stock': fn.includes('stock') || fn.includes('main_stock') || fn.includes('manager'),
            'adjust': fn.includes('stock'),

            // Manager
            'manager-approvals': fn.includes('manager'),
            'employees': fn.includes('manager'),
            'withdrawals': fn.includes('manager') || fn.includes('sales') || fn.includes('stock') || auth.user.delegatedPermissions?.some(p=>p.enabled&&p.key==='withdrawals.approve'),

            // Cashier
            'cashier': fn.includes('cashier') || fn.includes('manager'),
            'cashier-log': fn.includes('cashier') || fn.includes('manager'),

            // Sales
            'sales': fn.includes('sales') || fn.includes('manager') || auth.user.delegatedPermissions?.some(p=>p.enabled&&p.key==='receipts.create'),
            'receipts': fn.includes('sales') || fn.includes('manager') || fn.includes('cashier') || has('receipts.create'),

            // Shop buyer
            'shop-buyer': fn.includes('shop_buyer') || fn.includes('manager'),

            // Accounting
            'generate': fn.includes('accounting') || fn.includes('manager') || has('accounting.create', 'accounting.approve'),
            'advances': fn.includes('accounting') || fn.includes('manager') || has('payroll.manage'),

            // Never for employees
            'audit': false,
            'reports': false,
            'branches': false,
            'branch-detail': fn.includes('manager') && auth.company?.settings?.managerAccess?.warehouses === true,
            'employees-by-branch': fn.includes('manager') && auth.company?.settings?.managerAccess?.users === true,
            'warehouses': fn.includes('manager') && auth.company?.settings?.managerAccess?.warehouses === true,
            'users': fn.includes('manager') && auth.company?.settings?.managerAccess?.users === true,
            'permissions': fn.includes('manager') && auth.company?.settings?.managerAccess?.taskPermissions === true,
            'inventory-mode': fn.includes('manager'),
            'customers': fn.includes('manager') || fn.includes('sales') || fn.includes('cashier'),
            'suppliers': false,
            'end-of-day': fn.includes('manager'),
            'applicants': fn.includes('manager') && auth.company?.settings?.managerAccess?.applications === true, 'governance': false
        };

        return Boolean(map[page] || (page === 'permissions' && role === 'employer'));
    }
};
