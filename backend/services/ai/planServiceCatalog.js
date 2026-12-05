const AI_SERVICE_CATALOG = Object.freeze([
    { key: 'business_overview', label: 'Business overview', description: 'Company summary, key metrics and general insights.' },
    { key: 'inventory_intelligence', label: 'Inventory intelligence', description: 'Stock levels, movement and replenishment insights.' },
    { key: 'sales_intelligence', label: 'Sales intelligence', description: 'Sales trends, product and cashier analysis.' },
    { key: 'financial_intelligence', label: 'Financial intelligence', description: 'Expenses, purchases and financial trend analysis.' },
    { key: 'workforce_intelligence', label: 'Workforce intelligence', description: 'Attendance and workforce patterns.' },
    { key: 'purchasing_supplier_intelligence', label: 'Purchasing and supplier intelligence', description: 'Purchases, supplier prices and outstanding activity.' },
    { key: 'customer_intelligence', label: 'Customer intelligence', description: 'Customer activity and purchasing patterns.' },
    { key: 'predictive_analytics', label: 'Predictive analytics', description: 'Data-supported forecasts with uncertainty and limitations.' },
    { key: 'receipt_investigations', label: 'Receipt investigations', description: 'Potential transaction irregularities for authorised review.' },
    { key: 'management_reports', label: 'Management reports', description: 'Management summaries and downloadable reports.' },
    { key: 'business_chat', label: 'Business command assistant', description: 'Ask questions about licensed company information.' },
    { key: 'automation_alerts', label: 'Monitoring and alerts', description: 'Scheduled analysis and business alerts.' },
    { key: 'business_context_memory', label: 'Business context and memory', description: 'Company-specific business context and management preferences.' }
]);

const AI_SERVICE_KEYS = Object.freeze(AI_SERVICE_CATALOG.map(item => item.key));
module.exports = { AI_SERVICE_CATALOG, AI_SERVICE_KEYS };
