const engines = [
    { id: 'general_manager_core', name: 'AI General Manager Core', layer: 'orchestration', state: 'implemented', integration: 'generalManagerCore' },
    { id: 'business_intelligence', name: 'Business Intelligence', layer: 'analysis', state: 'implemented', integration: 'businessIntelligenceService' },
    { id: 'data_analysis', name: 'Data Analysis', layer: 'analysis', state: 'implemented', integration: 'businessIntelligenceService' },
    { id: 'inventory_intelligence', name: 'Inventory Intelligence', layer: 'analysis', state: 'partial', integration: 'businessIntelligenceService; expiry, safety-stock, lead-time and inbound-risk signals use recorded data' },
    { id: 'financial_intelligence', name: 'Financial Intelligence', layer: 'analysis', state: 'partial', integration: 'businessIntelligenceService; net-profit estimate, cash-flow components, reconciliation summaries and subledger aging with accountant limitations' },
    { id: 'workforce_intelligence', name: 'Employee and Workforce Intelligence', layer: 'analysis', state: 'partial', integration: 'aiDomainIntelligenceService; attendance, payroll components, schedules, tasks and capacity signals; contract/legal rules remain configurable' },
    { id: 'attendance_monitoring', name: 'Attendance Monitoring', layer: 'analysis', state: 'partial', integration: 'aiDomainIntelligenceService; approved leave, holidays and early-departure reconciliation; individual contracts remain configurable' },
    { id: 'sales_intelligence', name: 'Sales Intelligence', layer: 'analysis', state: 'partial', integration: 'businessIntelligenceService; targets are not configured, while discounts, refunds and duplicate payment identifiers are analyzed' },
    { id: 'purchasing_intelligence', name: 'Purchasing Intelligence', layer: 'analysis', state: 'implemented', integration: 'confirmed purchase summaries, item price changes, lead-time and delivery-risk records' },
    { id: 'customer_intelligence', name: 'Customer Intelligence', layer: 'analysis', state: 'implemented', integration: 'cohorts, repeat activity, LTV estimate, churn window and deterministic segments' },
    { id: 'supplier_intelligence', name: 'Supplier Intelligence', layer: 'analysis', state: 'implemented', integration: 'purchase history, price movement, delivery reliability and supplier scoring' },
    { id: 'predictive_analytics', name: 'Predictive Analytics', layer: 'analysis', state: 'partial', integration: 'trend, holdout evaluation, weekday adjustment and cash-flow run-rate; not a validated production ML model' },
    { id: 'anomaly_detection', name: 'Anomaly Detection', layer: 'analysis', state: 'partial', integration: 'rule-based businessIntelligenceService findings' },
    { id: 'recommendations', name: 'Recommendation Engine', layer: 'decision_support', state: 'partial', integration: 'advisory recommendations from findings and basic forecasts' },
    { id: 'alerts_notifications', name: 'Alert and Notification Engine', layer: 'governance', state: 'partial', integration: 'scheduled high-priority monitoring with duplicate suppression' },
    { id: 'employer_approval', name: 'Employer Approval Engine', layer: 'governance', state: 'partial', integration: 'AIApproval and protected routes; no ERP action executor' },
    { id: 'business_context_memory', name: 'AI Memory and Business Context', layer: 'context', state: 'implemented', integration: 'businessContextService and AIMemory CRUD; tenant-scoped context is included in assessments and command answers' },
    { id: 'reporting_explanation', name: 'Reporting and Explanation Engine', layer: 'presentation', state: 'partial', integration: 'management report routes and optional provider explanations' },
    { id: 'security_permissions', name: 'AI Security and Permission Engine', layer: 'security', state: 'implemented', integration: 'auth middleware, subscription gate and tenant-scoped services; broad acceptance audit remains' },
    { id: 'audit_activity', name: 'AI Audit and Activity Engine', layer: 'governance', state: 'partial', integration: 'AIActivity logging on implemented flows; failure coverage incomplete' }
];

function listEngines() {
    return engines.map(({ id, name, layer, state, integration }) => ({ id, name, layer, state, integration }));
}

module.exports = { listEngines };
