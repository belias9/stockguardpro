const menuConfig = {
    employer: [
        { label: 'Main', items: [
            { page: 'dashboard', icon: 'fa-tachometer-alt', label: 'Dashboard' },
            { page: 'tutorial', icon: 'fa-chalkboard-teacher', label: 'Workflow Tutorial' }
        ]},
        { label: 'Setup', items: [
            { page: 'branch-detail', icon: 'fa-code-branch', label: 'Branches & Warehouses' },
            { page: 'stores', icon: 'fa-store', label: 'Stores' },
            { page: 'archive', icon: 'fa-archive', label: 'Historical Archive' },
            { page: 'governance', icon: 'fa-landmark', label: 'Ownership & Co-employers' },
            { page: 'subscription', icon: 'fa-credit-card', label: 'Subscription' },
        ]},
        { label: 'Stock', items: [
            { page: 'inventory', icon: 'fa-boxes', label: 'Inventory' },
            { page: 'inventory-mode', icon: 'fa-clipboard-check', label: 'Inventory Mode' },
            { page: 'withdrawals', icon: 'fa-dolly', label: 'Withdrawals' },
            { page: 'manager-approvals', icon: 'fa-check-circle', label: 'Approvals' },
            { page: 'receipts', icon: 'fa-receipt', label: 'Receipts' },
            { page: 'receipt-service', icon: 'fa-concierge-bell', label: 'Receipt Serving' },
            { page: 'unserved-receipts', icon: 'fa-clipboard-list', label: 'Unserved Receipts' },
            { page: 'cashier-log', icon: 'fa-book', label: 'Cashier Log' },
            { page: 'stock-log', icon: 'fa-history', label: 'Stock Log' },
            { page: 'low-stock', icon: 'fa-exclamation-triangle', label: 'Low Stock' }
        ]},
        { label: 'Finance', items: [
            { page: 'accounting', icon: 'fa-book', label: 'Accounting' }
        ]},
        { label: 'Purchasing', items: [
            { page: 'shop-buyer', icon: 'fa-shopping-cart', label: 'Purchases' },
            { page: 'stock-ops', icon: 'fa-boxes', label: 'Stock Operations' }
        ]},
        { label: 'Workforce', items: [
            { page: 'attendance', icon: 'fa-fingerprint', label: 'Attendance' },
            { page: 'leave', icon: 'fa-calendar-check', label: 'Leave & Late Requests' },
            { page: 'salary', icon: 'fa-money-bill-wave', label: 'Salary' },
            { page: 'employees-by-branch', icon: 'fa-users-cog', label: 'Employees by Branch' },
            { page: 'users', icon: 'fa-user-shield', label: 'Users & Roles' },
            { page: 'permissions', icon: 'fa-user-lock', label: 'Task Permissions' },
            { page: 'applicants', icon: 'fa-user-plus', label: 'Applications' },
        ]},
        { label: 'Communication', items: [
            { page: 'messages', icon: 'fa-envelope', label: 'Messages' },
            { page: 'support', icon: 'fa-life-ring', label: 'Support Centre' }
        ]},
        { label: 'Admin', items: [
            { page: 'customers', icon: 'fa-user-friends', label: 'Customers' },
            { page: 'suppliers', icon: 'fa-truck', label: 'Suppliers' },
            { page: 'audit', icon: 'fa-clipboard-list', label: 'Audit Trail' },
            { page: 'reports', icon: 'fa-chart-pie', label: 'Reports' },
            { page: 'end-of-day', icon: 'fa-calendar-day', label: 'End of Day' },
            { page: 'settings', icon: 'fa-cog', label: 'Settings' }
            ,{ page: 'policies', icon: 'fa-file-signature', label: 'Policies & Certificates' }
        ]}
    ],
    employee: {
        base: [
            { label: 'Main', items: [
                { page: 'dashboard', icon: 'fa-tachometer-alt', label: 'Dashboard' },
                { page: 'tutorial', icon: 'fa-chalkboard-teacher', label: 'Workflow Tutorial' },
                { page: 'receipt-service', icon: 'fa-concierge-bell', label: 'Receipt Serving' }
            ]},
        ],
        functionMenus: {
            stock: [
                { label: 'Stock', items: [
                    { page: 'stock-ops', icon: 'fa-boxes', label: 'Enter & Stock Operations' },
                    { page: 'stock-log', icon: 'fa-history', label: 'Stock Log' },
                    { page: 'counting', icon: 'fa-calculator', label: 'Stock Counting' },
                    { page: 'withdrawals', icon: 'fa-truck', label: 'Outing & Transfers' }
                ]}
            ],
            main_stock: [
                { label: 'Main Stock', items: [
                    { page: 'stock-ops', icon: 'fa-boxes', label: 'Enter & Stock Operations' },
                    { page: 'inventory', icon: 'fa-boxes', label: 'Inventory' },
                    { page: 'stock-log', icon: 'fa-history', label: 'Stock Log' },
                    { page: 'counting', icon: 'fa-calculator', label: 'Stock Counting' },
                    { page: 'withdrawals', icon: 'fa-truck', label: 'Outing & Transfers' }
                ]}
            ],
            manager: [
                { label: 'Management', items: [
                    { page: 'manager-approvals', icon: 'fa-check-circle', label: 'Approvals' },
                    { page: 'inventory', icon: 'fa-boxes', label: 'Branch Inventory' },
                    { page: 'receipts', icon: 'fa-receipt', label: 'Branch Receipts' },
                    { page: 'unserved-receipts', icon: 'fa-clipboard-list', label: 'Unserved Receipts' },
                    { page: 'cashier', icon: 'fa-money-bill', label: 'Confirm Payments' },
                    { page: 'cashier-log', icon: 'fa-book', label: 'Cashier Log' },
                    { page: 'stock-log', icon: 'fa-history', label: 'Stock Log' },
                    { page: 'counting', icon: 'fa-calculator', label: 'Stock Counting' },
                    { page: 'inventory-mode', icon: 'fa-clipboard-check', label: 'Inventory Mode' },
                    { page: 'end-of-day', icon: 'fa-calendar-day', label: 'Branch End-of-Day Report' },
                    { page: 'warehouses', icon: 'fa-warehouse', label: 'Warehouses' },
                    { page: 'users', icon: 'fa-users-cog', label: 'Assign Employees' },
                    { page: 'permissions', icon: 'fa-user-lock', label: 'Task Permissions' },
                    { page: 'applicants', icon: 'fa-user-plus', label: 'Applications' },
                    { page: 'customers', icon: 'fa-user-friends', label: 'Branch Customers' }
                ]}
            ],
            cashier: [
                { label: 'Cashier', items: [
                    { page: 'cashier', icon: 'fa-money-bill', label: 'Payments' },
                    { page: 'cashier-log', icon: 'fa-book', label: 'Cashier Log' },
                    { page: 'accounting', icon: 'fa-book', label: 'Customer Credit & Branch Expenses' },
                    { page: 'customers', icon: 'fa-user-friends', label: 'Branch Customers' }
                ]}
            ],
            sales: [
                { label: 'Sales', items: [
                    { page: 'sales', icon: 'fa-receipt', label: 'My Sales' },
                    { page: 'counting', icon: 'fa-calculator', label: 'Stock Counting' },
                    { page: 'withdrawals', icon: 'fa-dolly', label: 'Request Store Transfer' },
                    { page: 'customers', icon: 'fa-user-friends', label: 'Branch Customers' }
                ]}
            ],
            shop_buyer: [
                { label: 'Purchasing', items: [
                    { page: 'shop-buyer', icon: 'fa-shopping-cart', label: 'Purchases' }
                ]}
            ],
            accounting: [
                { label: 'Accounting', items: [
                    { page: 'accounting', icon: 'fa-book', label: 'Accounting' },
                    { page: 'salary', icon: 'fa-money-bill-wave', label: 'Salaries' }
                ]}
            ],
            none: []
        },
        tail: [
            { label: 'Inventory', items: [
                { page: 'browse-inventory', icon: 'fa-boxes', label: 'Browse Items' }
            ]},
            { label: 'Workforce', items: [
                { page: 'attendance', icon: 'fa-fingerprint', label: 'My Attendance' },
                { page: 'leave', icon: 'fa-calendar-check', label: 'Leave Requests' },
                { page: 'salary', icon: 'fa-money-bill-wave', label: 'My Salary' }
            ]},
            { label: 'Communication', items: [
                { page: 'messages', icon: 'fa-envelope', label: 'Messages' },
                { page: 'support', icon: 'fa-life-ring', label: 'Support Centre' }
            ]},
            { label: 'Company', items: [
                { page: 'policies', icon: 'fa-file-signature', label: 'Policies & Certificates' }
            ]},
            { label: 'Account', items: [
                { page: 'settings', icon: 'fa-cog', label: 'My Settings' }
            ]}
        ]
    }
};
