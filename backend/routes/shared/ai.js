const express = require('express');
const router = express.Router();
const { protect, authorize, authorizeFunction, authorizeBranch } = require('../../middleware/auth');
const { aiLimiter } = require('../../middleware/ratelimiter');
const aiService = require('../../services/aiService');
const Inventory = require('../../models/Inventory');
const dashboardService = require('../../services/dashboardService');
const Receipt = require('../../models/Receipt');
const AccountingEntry = require('../../models/AccountingEntry');
const AIConfig = require('../../models/AIConfig');
const AIInsight = require('../../models/AIInsight');
const AIActivity = require('../../models/AIActivity');
const AIApproval = require('../../models/AIApproval');
const AIMemory = require('../../models/AIMemory');
const businessIntelligence = require('../../services/businessIntelligenceService');
const { notifyApprovalIncharge } = require('../../services/notificationService');
const predictiveAnalytics = require('../../services/predictiveAnalyticsService');
const aiDomainIntelligence = require('../../services/aiDomainIntelligenceService');
const AIReceiptInvestigation = require('../../models/AIReceiptInvestigation');
const receiptInvestigation = require('../../services/receiptInvestigationService');
const syncService = require('../../services/syncService');
const aiAnalysisQueue = require('../../services/aiAnalysisQueueService');
const generalManagerCore = require('../../services/ai/generalManagerCore');
const businessContext = require('../../services/ai/businessContextService');
const Subscription = require('../../models/Subscription');
const { AI_SERVICE_KEYS } = require('../../services/ai/planServiceCatalog');
const { getPlatformName } = require('../../services/platformBrandingService');

router.use(protect);
router.use(authorizeBranch);

async function getAIConfig(company) {
    return AIConfig.findOneAndUpdate({ company }, { $setOnInsert: { company } }, { new: true, upsert: true, setDefaultsOnInsert: true }).lean();
}
function createAIActivity(req, entry) {
    const branch = req.user.role === 'employer' ? (req.branch || null) : (req.user.branch || null);
    return AIActivity.create({ ...entry, company: req.user.company, actor: req.user._id, branch });
}

async function requireGeneralManagerRead(req, res, options = {}) {
    const [config, subscription] = await Promise.all([
        getAIConfig(req.user.company),
        Subscription.findOne({ company: req.user.company }).populate('plan', 'key name features aiServices').lean()
    ]);
    const features = subscription?.plan?.features || [];
    const planIncludesGeneralManager = features.includes('ai_general_manager');
    const expiry = subscription?.status === 'trial' ? subscription.trialEndsAt : subscription?.expiresAt;
    const subscriptionActive = ['active', 'trial', 'grace_period'].includes(subscription?.status) && (!expiry || new Date(expiry) > new Date());
    if (!subscriptionActive || !planIncludesGeneralManager) {
        res.status(402).json({ success: false, error: 'The Master AI General Manager requires an active subscription whose plan includes the Master AI feature', code: 'AI_GENERAL_MANAGER_PLAN_REQUIRED', ...(req.user.role === 'employer' ? { subscriptionStatus: subscription?.status || 'none', planName: subscription?.plan?.name || null, planIncludesGeneralManager } : {}) });
        return null;
    }
    const allowedServices = Array.isArray(subscription.plan.aiServices) ? subscription.plan.aiServices : AI_SERVICE_KEYS;
    if (options.service && !allowedServices.includes(options.service)) {
        res.status(403).json({ success: false, error: 'This Master AI service is not included in the company plan', code: 'AI_SERVICE_NOT_IN_PLAN', service: options.service });
        return null;
    }
    const isManager = req.user.role === 'employee' && req.user.activeRoles?.includes('manager');
    if (!config.enabled && !options.allowDisabled) { res.status(423).json({ success: false, error: 'AI General Manager is disabled for this company' }); return null; }
    if (req.user.role !== 'employer' && !(isManager && config.managerAccess)) { res.status(403).json({ success: false, error: 'AI General Manager access is restricted to the employer' }); return null; }
    return Object.assign(config, { allowedServices, subscriptionStatus: subscription.status, planName: subscription.plan.name });
}

function insightService(title = '') {
    const value = String(title).toLowerCase();
    if (/stock|inventory/.test(value)) return 'inventory_intelligence';
    if (/expense/.test(value)) return 'financial_intelligence';
    if (/purchase|supplier/.test(value)) return ['financial_intelligence', 'purchasing_supplier_intelligence'];
    if (/revenue|profit|sales|discount|receipt|cashier/.test(value)) return 'sales_intelligence';
    if (/attendance|late|employee|workforce/.test(value)) return 'workforce_intelligence';
    if (/customer/.test(value)) return 'customer_intelligence';
    if (/forecast|predict|demand/.test(value)) return 'predictive_analytics';
    return 'business_overview';
}

function activityIsLicensed(item, services) {
    const action = String(item.action || '').toLowerCase();
    if (action.includes('financial')) return services.has('financial_intelligence');
    if (action.includes('sales')) return services.has('sales_intelligence');
    if (action.includes('inventory')) return services.has('inventory_intelligence');
    if (action.includes('workforce') || action.includes('attendance')) return services.has('workforce_intelligence');
    if (action.includes('customer')) return services.has('customer_intelligence');
    if (action.includes('supplier') || action.includes('purchase')) return services.has('purchasing_supplier_intelligence');
    if (action.includes('predict')) return services.has('predictive_analytics');
    if (action.includes('receipt_investigation')) return services.has('receipt_investigations');
    if (action.includes('report')) return services.has('management_reports');
    if (action.includes('memory') || action.includes('context')) return services.has('business_context_memory');
    if (action.includes('business_command')) {
        const request = String(item.request || '').toLowerCase();
        if (/expense|profit|financial|cash flow|accounting/.test(request)) return services.has('financial_intelligence') && services.has('business_chat');
        if (/sales|revenue|cashier/.test(request)) return services.has('sales_intelligence') && services.has('business_chat');
        if (/stock|inventory|reorder|restock/.test(request)) return services.has('inventory_intelligence') && services.has('business_chat');
        if (/attendance|employee|late|staff/.test(request)) return services.has('workforce_intelligence') && services.has('business_chat');
        if (/customer/.test(request)) return services.has('customer_intelligence') && services.has('business_chat');
        if (/supplier|purchase/.test(request)) return services.has('purchasing_supplier_intelligence') && services.has('business_chat');
        return services.has('business_chat') && services.has('business_overview');
    }
    if (action.includes('approval')) return services.has('business_chat');
    if (action.includes('assessment') || action.includes('business_overview') || action.includes('insight')) return services.has('business_overview');
    return false;
}

async function buildLicensedManagementReport(req, config, periodOptions = {}) {
    const assessment = await generalManagerCore.getAssessment(req, config, periodOptions);
    const platformName = await getPlatformName();
    const facts = assessment.classifications.verifiedFacts || {};
    const stats = assessment.classifications.calculatedStatistics || {};
    const summary = [
        stats.revenue !== undefined ? `Recorded revenue was ${stats.revenue}.` : null,
        stats.grossProfit !== undefined ? `Recorded gross profit was ${stats.grossProfit}.` : null,
        stats.approvedOperatingExpenses !== undefined ? `Approved operating expenses were ${stats.approvedOperatingExpenses}.` : null,
        facts.lowStockItems !== undefined ? `${facts.lowStockItems} item(s) are low in stock.` : null
    ].filter(Boolean).join(' ') || 'The selected report period has no metrics from the services licensed to this plan.';
    const template = ['executive', 'operations', 'financial'].includes(periodOptions.template) ? periodOptions.template : 'executive';
    const domains = template === 'financial' ? { finance: assessment.domains.finance } : template === 'operations' ? { inventory: assessment.domains.inventory, workforce: assessment.domains.workforce, suppliers: assessment.domains.suppliers } : assessment.domains;
    return { platformName, template, generatedAt: assessment.generatedAt, period: assessment.period, executiveSummary: summary, classifications: assessment.classifications, domains, findings: assessment.classifications.unverifiedAnomalies, limitations: assessment.limitations, scope: assessment.scope };
}

// Consolidated, deterministic assessment assembled from the existing domain engines.
router.get('/general-manager/assessment', aiLimiter, async (req, res, next) => {
    try {
        const config = await requireGeneralManagerRead(req, res, { service: 'business_overview' }); if (!config) return;
        const assessment = await generalManagerCore.getAssessment(req, config, { days: req.query.days });
        await createAIActivity(req, {
            action: 'general_manager_assessment',
            status: 'completed',
            source: 'deterministic',
            resultSummary: `Assessment generated; ${assessment.unavailableEngines.length} analysis source(s) unavailable`
        });
        res.json({ success: true, assessment });
    } catch (err) { next(err); }
});

router.get('/general-manager/business-context', aiLimiter, async (req, res, next) => {
    try {
        const config = await requireGeneralManagerRead(req, res, { service: 'business_context_memory' }); if (!config) return;
        const context = await businessContext.getBusinessContext(req, { days: req.query.days });
        await createAIActivity(req, { action: 'business_context_reviewed', status: 'completed', source: 'deterministic' });
        res.json({ success: true, context });
    } catch (err) { next(err); }
});

// GET /api/ai/general-manager/overview — verified company/branch-scoped metrics
router.get('/general-manager/overview', aiLimiter, async (req, res, next) => {
    try {
        const config = await requireGeneralManagerRead(req, res, { service: 'business_overview' }); if (!config) return;
        const rawSnapshot = await businessIntelligence.getSnapshot(req, { start: req.query.start, end: req.query.end });
        const allowed = new Set(config.allowedServices);
        const snapshot = { ...rawSnapshot, current: { ...rawSnapshot.current }, previous: rawSnapshot.previous ? { ...rawSnapshot.previous } : null, comparison: rawSnapshot.comparison ? { ...rawSnapshot.comparison } : null };
        for (const data of [snapshot.current, snapshot.previous].filter(Boolean)) {
            if (!allowed.has('sales_intelligence')) for (const key of ['receipts', 'revenue', 'costOfSales', 'grossProfit', 'discounts']) delete data[key];
            if (!allowed.has('financial_intelligence') && !allowed.has('purchasing_supplier_intelligence')) for (const key of ['expenses', 'purchaseSpend']) delete data[key];
            if (!allowed.has('inventory_intelligence')) delete data.inventory;
        }
        if (snapshot.comparison) {
            if (!allowed.has('sales_intelligence')) for (const key of ['revenuePercent', 'grossProfitPercent', 'receiptsPercent']) delete snapshot.comparison[key];
            if (!allowed.has('financial_intelligence')) delete snapshot.comparison.expensePercent;
            if (!allowed.has('financial_intelligence') && !allowed.has('purchasing_supplier_intelligence')) delete snapshot.comparison.purchaseSpendPercent;
        }
        const findings = (await businessIntelligence.getFindings(req, rawSnapshot, config.thresholds)).filter(item => {
            const title = String(item.title || '').toLowerCase();
            if (/stock|inventory/.test(title)) return allowed.has('inventory_intelligence');
            if (/expense|purchase/.test(title)) return allowed.has('financial_intelligence') || allowed.has('purchasing_supplier_intelligence');
            if (/revenue|profit|sales|discount|receipt/.test(title)) return allowed.has('sales_intelligence');
            return true;
        });
        const persisted = [];
        for (const finding of findings) {
            const record = await AIInsight.findOneAndUpdate(
                { company: req.user.company, branch: snapshot.scope.branch, title: finding.title, status: { $in: ['open', 'acknowledged'] } },
                { $set: { ...finding, branch: snapshot.scope.branch, period: { start: snapshot.current.start, end: snapshot.current.end }, generatedBy: 'deterministic', updatedAt: new Date() }, $setOnInsert: { company: req.user.company } },
                { new: true, upsert: true, setDefaultsOnInsert: true }
            ).lean();
            persisted.push(record);
        }
        await createAIActivity(req, { action: 'business_overview', status: 'completed', source: 'deterministic', resultSummary: `Generated ${findings.length} finding(s)` });
        res.json({ success: true, provider: 'deterministic', snapshot, findings: persisted });
    } catch (err) { next(err); }
});

// GET /api/ai/general-manager/insights — persisted findings with tenant/branch scope
router.get('/general-manager/comparison', aiLimiter, async (req, res, next) => {
    try {
        const config = await requireGeneralManagerRead(req, res, { service: 'business_overview' }); if (!config) return;
        const raw = await businessIntelligence.getCalendarComparison(req, req.query.period || 'day');
        const allowed = new Set(config.allowedServices);
        const result = { ...raw, current: { ...raw.current }, previous: { ...raw.previous }, comparison: { ...raw.comparison } };
        for (const period of [result.current, result.previous]) {
            if (!allowed.has('sales_intelligence')) for (const key of ['receipts', 'revenue', 'costOfSales', 'grossProfit', 'discounts']) delete period[key];
            if (!allowed.has('financial_intelligence') && !allowed.has('purchasing_supplier_intelligence')) for (const key of ['expenses', 'purchaseSpend']) delete period[key];
            if (!allowed.has('inventory_intelligence')) delete period.inventory;
        }
        if (!allowed.has('sales_intelligence')) for (const key of ['revenuePercent', 'grossProfitPercent', 'receiptsPercent']) delete result.comparison[key];
        if (!allowed.has('financial_intelligence')) delete result.comparison.expensePercent;
        if (!allowed.has('financial_intelligence') && !allowed.has('purchasing_supplier_intelligence')) delete result.comparison.purchaseSpendPercent;
        res.json({ success: true, comparison: result });
    } catch (err) { next(err); }
});

router.get('/general-manager/insights', aiLimiter, async (req, res, next) => {
    try {
        const config = await requireGeneralManagerRead(req, res, { service: 'business_overview' }); if (!config) return;
        const branch = req.user.role === 'employer' ? (req.branch || null) : req.user.branch;
        const query = { company: req.user.company, ...(branch ? { branch } : {}) };
        const insights = await AIInsight.find(query).sort({ createdAt: -1 }).limit(Math.min(Number(req.query.limit) || 50, 100)).lean();
        res.json({ success: true, insights: insights.filter(item => { const needed = insightService(item.title); return Array.isArray(needed) ? needed.some(service => config.allowedServices.includes(service)) : config.allowedServices.includes(needed); }) });
    } catch (err) { next(err); }
});

router.get('/general-manager/predictions', aiLimiter, async (req, res, next) => {
    try {
        const config = await requireGeneralManagerRead(req, res, { service: 'predictive_analytics' }); if (!config) return;
        const predictions = await predictiveAnalytics.getPredictions(req, { historyDays: req.query.historyDays, forecastDays: req.query.forecastDays });
        await createAIActivity(req, { action: 'predictive_analysis', status: 'completed', source: 'deterministic', resultSummary: `Generated ${predictions.products.length} inventory forecast(s)` });
        res.json({ success: true, predictions });
    } catch (err) { next(err); }
});

router.get('/general-manager/workforce', aiLimiter, async (req, res, next) => {
    try { const config = await requireGeneralManagerRead(req, res, { service: 'workforce_intelligence' }); if (!config) return; const report = await aiDomainIntelligence.workforce(req, req.query.days); await createAIActivity(req, { action: 'workforce_analysis', status: 'completed', source: 'deterministic' }); res.json({ success: true, report }); } catch (err) { next(err); }
});
router.get('/general-manager/payroll-workforce', aiLimiter, async (req, res, next) => {
    try { const config = await requireGeneralManagerRead(req, res, { service: 'workforce_intelligence' }); if (!config) return; res.json({ success: true, report: await aiDomainIntelligence.payrollWorkforce(req, req.query.months) }); } catch (err) { next(err); }
});
router.get('/general-manager/workload', aiLimiter, async (req, res, next) => {
    try { const config = await requireGeneralManagerRead(req, res, { service: 'workforce_intelligence' }); if (!config) return; res.json({ success: true, report: await aiDomainIntelligence.workloadAnalysis(req, req.query.days) }); } catch (err) { next(err); }
});

router.get('/general-manager/customers', aiLimiter, async (req, res, next) => {
    try { const config = await requireGeneralManagerRead(req, res, { service: 'customer_intelligence' }); if (!config) return; const report = await aiDomainIntelligence.customers(req, req.query.days); await createAIActivity(req, { action: 'customer_analysis', status: 'completed', source: 'deterministic' }); res.json({ success: true, report }); } catch (err) { next(err); }
});

router.get('/general-manager/suppliers', aiLimiter, async (req, res, next) => {
    try { const config = await requireGeneralManagerRead(req, res, { service: 'purchasing_supplier_intelligence' }); if (!config) return; const report = await aiDomainIntelligence.suppliers(req, req.query.days); await createAIActivity(req, { action: 'supplier_analysis', status: 'completed', source: 'deterministic' }); res.json({ success: true, report }); } catch (err) { next(err); }
});

router.get('/general-manager/sales', aiLimiter, async (req, res, next) => {
    try { const config = await requireGeneralManagerRead(req, res, { service: 'sales_intelligence' }); if (!config) return; res.json({ success: true, report: await businessIntelligence.getSalesAnalysis(req, req.query.days) }); } catch (err) { next(err); }
});
router.get('/general-manager/sales-target', aiLimiter, async (req, res, next) => {
    try { const config = await requireGeneralManagerRead(req, res, { service: 'sales_intelligence' }); if (!config) return; res.json({ success: true, report: await businessIntelligence.getSalesTargetAnalysis(req, req.query.period) }); } catch (err) { next(err); }
});
router.put('/general-manager/sales-target', authorize('employer'), async (req, res, next) => {
    try {
        const period = String(req.body?.period || ''); if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) return res.status(400).json({ success: false, error: 'period must use YYYY-MM format' });
        const target = {}; for (const key of ['revenue', 'receipts', 'grossProfit']) if (req.body[key] !== undefined) { const value = Number(req.body[key]); if (!Number.isFinite(value) || value < 0) return res.status(400).json({ success: false, error: `${key} must be non-negative` }); target[key] = value; }
        const branch = req.body.branch || null; if (branch && String(req.branch || '') !== String(branch) && req.user.role !== 'employer') return res.status(403).json({ success: false, error: 'Branch not authorized' });
        const record = await require('../../models/SalesTarget').findOneAndUpdate({ company: req.user.company, branch, period }, { $set: { ...target, notes: String(req.body.notes || '').slice(0, 500), setBy: req.user._id } }, { new: true, upsert: true, setDefaultsOnInsert: true });
        res.json({ success: true, target: record });
    } catch (err) { next(err); }
});
router.get('/general-manager/receipt-investigation-analytics', aiLimiter, async (req, res, next) => {
    try { const config = await requireGeneralManagerRead(req, res, { service: 'receipt_investigations' }); if (!config) return; res.json({ success: true, report: await require('../../services/receiptInvestigationService').analytics(req, req.query.days) }); } catch (err) { next(err); }
});
router.get('/general-manager/financial', aiLimiter, async (req, res, next) => {
    try { const config = await requireGeneralManagerRead(req, res, { service: 'financial_intelligence' }); if (!config) return; res.json({ success: true, report: await businessIntelligence.getFinancialAnalysis(req, req.query.days) }); } catch (err) { next(err); }
});
router.get('/general-manager/subledger-aging', aiLimiter, async (req, res, next) => {
    try { const config = await requireGeneralManagerRead(req, res, { service: 'financial_intelligence' }); if (!config) return; res.json({ success: true, report: await businessIntelligence.getSubledgerAging(req) }); } catch (err) { next(err); }
});
router.get('/general-manager/inventory-intelligence', aiLimiter, async (req, res, next) => {
    try { const config = await requireGeneralManagerRead(req, res, { service: 'inventory_intelligence' }); if (!config) return; res.json({ success: true, report: await businessIntelligence.getInventoryAnalysis(req, req.query.days) }); } catch (err) { next(err); }
});
router.get('/general-manager/stock-distribution', aiLimiter, async (req, res, next) => {
    try { const config = await requireGeneralManagerRead(req, res, { service: 'inventory_intelligence' }); if (!config) return; res.json({ success: true, report: await businessIntelligence.getStockDistributionAnalysis(req, req.query.days) }); } catch (err) { next(err); }
});

router.get('/general-manager/report', aiLimiter, async (req, res, next) => {
    try {
        const config = await requireGeneralManagerRead(req, res, { service: 'management_reports' }); if (!config) return;
        const report = await buildLicensedManagementReport(req, config, { start: req.query.start, end: req.query.end, template: req.query.template });
        await createAIActivity(req, { action: 'management_report_generated', status: 'completed', source: 'deterministic' });
        res.json({ success: true, report });
    } catch (err) { next(err); }
});

router.get('/general-manager/report.csv', aiLimiter, async (req, res, next) => {
    try {
        const config = await requireGeneralManagerRead(req, res, { service: 'management_reports' }); if (!config) return;
        const report = await buildLicensedManagementReport(req, config, { start: req.query.start, end: req.query.end, template: req.query.template });
        const rows = [
            ['Metric', 'Value', 'Source'],
            ['Period start', report.period.start.toISOString(), 'Authenticated company records'],
            ['Period end', report.period.end.toISOString(), 'Authenticated company records'],
            ['Template', report.template, 'Requested report template'],
            ['Executive summary', report.executiveSummary, 'Licensed AI services'],
            ...Object.entries(report.classifications.verifiedFacts || {}).map(([key, value]) => [key, value, 'Licensed service analysis']),
            ...Object.entries(report.classifications.calculatedStatistics || {}).map(([key, value]) => [key, value, 'Licensed service analysis']),
            ...(report.findings || []).map(item => [`Finding: ${item.title}`, item.summary, item.kind])
        ];
        const csv = rows.map(row => row.map(value => `"${String(value ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
        await createAIActivity(req, { action: 'management_report_exported', status: 'completed', source: 'deterministic' });
        res.setHeader('Content-Disposition', 'attachment; filename="stockguardpro-management-report.csv"');
        res.type('text/csv').send(csv);
    } catch (err) { next(err); }
});

// PDF export uses the same verified deterministic report data as JSON/CSV.
// It is intentionally generated server-side and never includes provider
// secrets or unverified AI text as accounting facts.
router.get('/general-manager/report.pdf', aiLimiter, async (req, res, next) => {
    try {
        const config = await requireGeneralManagerRead(req, res, { service: 'management_reports' }); if (!config) return;
        const report = await buildLicensedManagementReport(req, config, { start: req.query.start, end: req.query.end, template: req.query.template });
        const PDFDocument = require('pdfkit');
        const doc = new PDFDocument({ margin: 48 });
        const chunks = [];
        doc.on('data', chunk => chunks.push(chunk));
        doc.on('end', () => { res.setHeader('Content-Type', 'application/pdf'); res.setHeader('Content-Disposition', 'attachment; filename="stockguardpro-management-report.pdf"'); res.send(Buffer.concat(chunks)); });
        doc.fontSize(18).text(`${report.platformName} Management Report`);
        doc.fontSize(9).fillColor('#555').text(`Generated ${new Date().toISOString()} | Period ${report.period.start.toISOString()} to ${report.period.end.toISOString()}`);
        doc.moveDown().fillColor('#000').fontSize(12).text('Executive summary');
        doc.fontSize(10).text(report.executiveSummary);
        doc.moveDown().fontSize(12).text('Verified facts and calculated statistics');
        doc.fontSize(10).text(JSON.stringify({ ...report.classifications.verifiedFacts, ...report.classifications.calculatedStatistics }, null, 2));
        doc.moveDown().fontSize(12).text('Findings and recommendations');
        if (!report.findings.length) doc.fontSize(10).text('No findings were generated from the available records.');
        report.findings.forEach(f => doc.fontSize(10).text(`[${f.priority}] ${f.title}: ${f.summary}`));
        doc.end();
        await createAIActivity(req, { action: 'management_report_pdf_exported', status: 'completed', source: 'deterministic' });
    } catch (err) { next(err); }
});

router.get('/general-manager/status', async (req, res, next) => {
    try {
        const config = await requireGeneralManagerRead(req, res, { allowDisabled: req.user.role === 'employer' }); if (!config) return;
        const branch = req.user.role === 'employer' ? (req.branch || null) : req.user.branch;
        const queue = process.env.APP_MODE === 'local' && branch ? await syncService.getQueueStats(branch) : null;
        res.json({ success: true, aiEnabled: config.enabled, allowedServices: config.allowedServices, planName: config.planName, subscriptionStatus: config.subscriptionStatus, provider: config.provider, providerConfigured: aiService.isConfigured(), mode: process.env.APP_MODE || 'cloud', synchronization: queue ? { state: queue.pending ? 'pending' : 'synced_or_empty', queue } : { state: 'online_or_cloud_managed' } });
    } catch (err) { next(err); }
});

router.get('/general-manager/queued-analyses', authorizeFunction('manager'), async (req, res, next) => {
    try { const config = await requireGeneralManagerRead(req, res, { service: 'business_chat' }); if (!config) return; const rows = await aiAnalysisQueue.listForCompany(req.user.company, req.user.role === 'employer' ? null : req.user._id, req.query.limit); res.json({ success: true, analyses: rows }); } catch (err) { next(err); }
});

router.post('/general-manager/receipt-investigations/scan', authorizeFunction('manager'), aiLimiter, async (req, res, next) => {
    try { const config = await requireGeneralManagerRead(req, res, { service: 'receipt_investigations' }); if (!config) return; const result = await receiptInvestigation.scan(req, req.body?.days); await createAIActivity(req, { action: 'receipt_investigation_scan', status: 'completed', source: 'deterministic', resultSummary: `Found ${result.candidates.length} candidate investigation(s)` }); res.json({ success: true, result }); } catch (err) { next(err); }
});

router.get('/general-manager/receipt-investigations', authorizeFunction('manager'), async (req, res, next) => {
    try { const config = await requireGeneralManagerRead(req, res, { service: 'receipt_investigations' }); if (!config) return; const branch = req.user.role === 'employer' ? (req.branch || null) : req.user.branch; const query = { company: req.user.company, ...(branch ? { branch } : {}) }; const investigations = await AIReceiptInvestigation.find(query).sort({ createdAt: -1 }).limit(100).lean(); res.json({ success: true, investigations }); } catch (err) { next(err); }
});

router.patch('/general-manager/receipt-investigations/:id', authorizeFunction('manager'), aiLimiter, async (req, res, next) => {
    try {
        const config = await requireGeneralManagerRead(req, res, { service: 'receipt_investigations' }); if (!config) return;
        const { faultStatus, inspectionNotes = '', resolution = '' } = req.body || {};
        if (!['confirmed_correct', 'confirmed_faulty'].includes(faultStatus)) return res.status(400).json({ success: false, error: 'An authorised inspection must confirm correct or faulty status' });
        const notes = String(inspectionNotes).trim();
        if (!notes) return res.status(400).json({ success: false, error: 'Inspection notes are required' });
        const branch = req.user.role === 'employer' ? (req.branch || null) : req.user.branch;
        const investigationScope = { _id: req.params.id, company: req.user.company, inspectionStatus: 'awaiting_inspection', ...(branch ? { branch } : {}) };
        const investigation = await AIReceiptInvestigation.findOneAndUpdate(investigationScope, { $set: { inspectionStatus: 'inspected', inspectionNotes: notes.slice(0, 2000), resolution: String(resolution).trim().slice(0, 2000), faultStatus, confirmedBy: req.user._id, confirmedByName: `${req.user.firstName} ${req.user.lastName}`, resolvedAt: new Date() }, $push: { inspectionHistory: { action: 'inspected', status: faultStatus, notes: notes.slice(0, 2000), resolution: String(resolution).trim().slice(0, 2000), actor: req.user._id, actorName: `${req.user.firstName} ${req.user.lastName}`, at: new Date() } } }, { new: true }).lean();
        if (!investigation) return res.status(404).json({ success: false, error: 'Investigation not found' });
        await createAIActivity(req, { action: 'receipt_investigation_resolved', status: 'completed', source: 'user', metadata: { investigationId: investigation._id, faultStatus } });
        res.json({ success: true, investigation, note: 'The receipt was not altered. Any correction still requires the normal receipt workflow.' });
    } catch (err) { next(err); }
});

// POST /api/ai/general-manager/command — allowlisted read-only commands only
router.post('/general-manager/command', aiLimiter, async (req, res, next) => {
    try {
        const command = String(req.body?.command || '').trim().slice(0, 500);
        if (!command) return res.status(400).json({ success: false, error: 'Command is required' });
        const lower = command.toLowerCase();
        const requestedService = /forecast|predict|future|demand/.test(lower) ? 'predictive_analytics' : /employee|attendance|late|workforce|staff/.test(lower) ? 'workforce_intelligence' : /customer/.test(lower) ? 'customer_intelligence' : /supplier|purchase|purchasing/.test(lower) ? 'purchasing_supplier_intelligence' : /receipt|transaction|refund|discount/.test(lower) ? 'receipt_investigations' : /expense|profit|financial|cash flow|accounting/.test(lower) ? 'financial_intelligence' : /sales|revenue|cashier/.test(lower) ? 'sales_intelligence' : /stock|inventory|reorder|restock/.test(lower) ? 'inventory_intelligence' : /branch|warehouse|store|structure/.test(lower) ? 'business_context_memory' : 'business_overview';
        const config = await requireGeneralManagerRead(req, res, { service: 'business_chat' }); if (!config) return;
        if (!config.allowedServices.includes(requestedService)) return res.status(403).json({ success: false, error: 'The service needed to answer this question is not included in this company plan', code: 'AI_SERVICE_NOT_IN_PLAN', service: requestedService });
        if (lower.includes('branch') && /best|perform|compare/.test(lower) && !config.allowedServices.includes('sales_intelligence')) return res.status(403).json({ success: false, error: 'Branch performance requires the sales intelligence service', code: 'AI_SERVICE_NOT_IN_PLAN', service: 'sales_intelligence' });
        const assessment = await generalManagerCore.getAssessment(req, config, { days: req.body?.days });
        const domains = assessment.domains;
        let response = { type: 'fact', title: 'Business overview', summary: `The report covers ${assessment.period.start.toISOString()} through ${assessment.period.end.toISOString()}. ${assessment.classifications.calculatedStatistics ? Object.entries(assessment.classifications.calculatedStatistics).map(([key, value]) => `${key}: ${value}`).join('; ') : 'No overview figures are available from the selected services.'}`, data: assessment.classifications };
        if (/workload|task|capacity|staffing/.test(lower)) {
            const workload = await aiDomainIntelligence.workloadAnalysis(req, req.body?.days);
            response = { type: 'calculation', title: 'Workload and staffing analysis', summary: `${workload.totals.overCapacity} employee(s) are over capacity, ${workload.totals.underAllocated} under-allocated and ${workload.totals.missingSchedules} missing schedules.`, data: workload };
        } else if (/payroll|salary|bonus|advance|debt|pension|insurance|tax/.test(lower)) {
            const payroll = await aiDomainIntelligence.payrollWorkforce(req, req.body?.months);
            response = { type: 'calculation', title: 'Payroll component analysis', summary: `${payroll.totals.salaryRecords} salary record(s), ${payroll.totals.pendingBonusApprovals} pending bonus approval(s), and ${payroll.totals.unpaidPeriods} unpaid-period signal(s).`, data: payroll };
        } else if (lower.includes('branch') && /best|perform|compare/.test(lower)) {
            const context = assessment.businessContext;
            const ranked = [...(context?.branchPerformance || [])].sort((a, b) => b.revenue - a.revenue);
            response = { type: 'calculation', title: 'Branch sales performance', summary: ranked.length ? `By confirmed receipt revenue for the last ${context.period.days} days, ${ranked[0].branch} is highest at ${ranked[0].revenue}; this ranks recorded sales only and does not establish overall branch performance.` : 'There are no confirmed branch sales records in this period.', data: ranked };
        } else if (/branch|warehouse|store|structure/.test(lower)) {
            const context = assessment.businessContext;
            const structure = context?.structure;
            response = structure ? { type: 'fact', title: 'Company structure', summary: `${structure.branches.length} visible branch(es), ${structure.warehouseCount} active warehouse(s), and ${structure.storeCount} active store(s).`, data: structure } : { type: 'fact', title: 'Company structure', summary: 'Company structure analysis is unavailable.' };
        } else if (/stock|running out|inventory/.test(lower)) response = { type: 'fact', title: 'Inventory status', summary: domains.inventory?.note || 'Inventory analysis is unavailable.', data: domains.inventory };
        else if (/sales|revenue/.test(lower)) response = { type: 'calculation', title: 'Sales performance', summary: domains.sales?.note || 'Sales analysis is unavailable.', data: domains.sales };
        else if (/expense|profit|financial|cash flow|accounting/.test(lower)) response = { type: 'calculation', title: 'Financial performance', summary: domains.finance?.note || 'Financial analysis is unavailable.', data: domains.finance };
        else if (/employee|attendance|late|workforce|staff/.test(lower)) response = { type: 'calculation', title: 'Workforce analysis', summary: domains.workforce?.note || 'Workforce analysis is unavailable.', data: domains.workforce };
        else if (/customer/.test(lower)) response = { type: 'calculation', title: 'Customer analysis', summary: domains.customers ? `${domains.customers.totalCustomers} customer(s), ${domains.customers.activeCustomers} active in the selected period.` : 'Customer analysis is unavailable.', data: domains.customers };
        else if (/supplier|purchase|purchasing/.test(lower)) response = { type: 'calculation', title: 'Supplier analysis', summary: domains.suppliers?.note || 'Supplier analysis is unavailable.', data: domains.suppliers };
        else if (/forecast|predict|future|demand/.test(lower)) response = { type: 'prediction', title: 'Business forecast', summary: assessment.classifications.predictions ? `Forecast horizon: ${assessment.classifications.predictions.forecastPeriodDays} days; confidence: ${assessment.classifications.predictions.confidence}.` : 'There is not enough data for a forecast.', data: assessment.classifications.predictions };
        const explanation = config.provider === 'openai' ? await aiService.explainBusinessQuestion(req, command, { assessment, response }) : { available: false, explanation: null, message: 'Deterministic provider selected.' };
        let queued = null;
        if (config.provider === 'openai' && !explanation.available) queued = await aiAnalysisQueue.enqueue({ company: req.user.company, requestedBy: req.user._id, question: command, snapshot: { assessment, response } });
        await createAIActivity(req, { action: 'business_command', status: 'completed', source: explanation.available ? 'openai' : 'deterministic', request: command, resultSummary: response.summary });
        res.json({ success: true, provider: explanation.available ? 'openai' : 'deterministic', response, explanation, queuedAnalysis: queued ? { id: queued._id, status: queued.status } : null, note: 'This is based on verified records and calculations; no operation was executed.' });
    } catch (err) { next(err); }
});

router.get('/general-manager/config', authorize('employer'), async (req, res, next) => {
    try { const config = await requireGeneralManagerRead(req, res, { allowDisabled: true }); if (!config) return; res.json({ success: true, config: { ...config, providerConfigured: aiService.isConfigured() } }); } catch (err) { next(err); }
});

router.put('/general-manager/config', authorize('employer'), async (req, res, next) => {
    try {
        const existing = await requireGeneralManagerRead(req, res, { allowDisabled: true }); if (!existing) return;
        const allowed = ['enabled', 'provider', 'managerAccess', 'automation', 'memoryEnabled'];
        const update = {};
        for (const key of allowed) if (req.body?.[key] !== undefined) update[key] = req.body[key];
        if (req.body?.alertEscalationHours !== undefined) update.alertEscalationHours = Number(req.body.alertEscalationHours);
        if (req.body?.analysisIntervalMinutes !== undefined) update.analysisIntervalMinutes = Number(req.body.analysisIntervalMinutes);
        if (req.body?.reportScheduleHourUtc !== undefined) update.reportScheduleHourUtc = Number(req.body.reportScheduleHourUtc);
        if (req.body?.weeklyReportDayUtc !== undefined) update.weeklyReportDayUtc = Number(req.body.weeklyReportDayUtc);
        if (req.body?.monthlyReportDayUtc !== undefined) update.monthlyReportDayUtc = Number(req.body.monthlyReportDayUtc);
        if (req.body?.reportSchedules && typeof req.body.reportSchedules === 'object') update.reportSchedules = {
            daily: !!req.body.reportSchedules.daily,
            weekly: !!req.body.reportSchedules.weekly,
            monthly: !!req.body.reportSchedules.monthly
        };
        if (req.body?.reportDelivery && typeof req.body.reportDelivery === 'object') update.reportDelivery = {
            inApp: req.body.reportDelivery.inApp !== false,
            email: !!req.body.reportDelivery.email,
            whatsapp: !!req.body.reportDelivery.whatsapp,
            emailRecipients: Array.isArray(req.body.reportDelivery.emailRecipients) ? req.body.reportDelivery.emailRecipients.map(value => String(value).trim()).filter(Boolean).slice(0, 20) : []
        };
        if (req.body?.thresholds && typeof req.body.thresholds === 'object') {
            const current = await getAIConfig(req.user.company);
            update.thresholds = {
                lowStockDays: req.body.thresholds.lowStockDays === undefined ? current.thresholds.lowStockDays : Number(req.body.thresholds.lowStockDays),
                anomalyPercent: req.body.thresholds.anomalyPercent === undefined ? current.thresholds.anomalyPercent : Number(req.body.thresholds.anomalyPercent)
            };
        }
        update.updatedBy = req.user._id;
        const config = await AIConfig.findOneAndUpdate({ company: req.user.company }, { $set: update, $setOnInsert: { company: req.user.company } }, { new: true, upsert: true, runValidators: true });
        await createAIActivity(req, { action: 'ai_configuration_update', status: 'completed', source: 'user', resultSummary: 'AI configuration updated' });
        res.json({ success: true, config: { ...config.toObject(), providerConfigured: aiService.isConfigured() } });
    } catch (err) { next(err); }
});

router.post('/general-manager/insights/:id/acknowledge', aiLimiter, async (req, res, next) => {
    try {
        const config = await requireGeneralManagerRead(req, res); if (!config) return;
        const branch = req.user.role === 'employer' ? (req.branch || null) : req.user.branch;
        const insightScope = { _id: req.params.id, company: req.user.company, status: 'open', ...(branch ? { branch } : {}) };
        const insight = await AIInsight.findOneAndUpdate(insightScope, { status: 'acknowledged', acknowledgedBy: req.user._id, acknowledgedAt: new Date() }, { new: true }).lean();
        if (!insight) return res.status(404).json({ success: false, error: 'Insight not found' });
        await createAIActivity(req, { action: 'insight_acknowledged', status: 'completed', source: 'user', metadata: { insightId: insight._id } });
        res.json({ success: true, insight });
    } catch (err) { next(err); }
});

router.get('/general-manager/activity', authorizeFunction('manager'), async (req, res, next) => {
    try {
        const config = await requireGeneralManagerRead(req, res, { service: 'business_chat' }); if (!config) return;
        const branch = req.user.role === 'employer' ? (req.branch || null) : req.user.branch;
        const activityQuery = { company: req.user.company, ...(branch ? { branch } : {}) };
        const activity = await AIActivity.find(activityQuery).sort({ createdAt: -1 }).limit(Math.min(Number(req.query.limit) || 50, 100)).lean();
        res.json({ success: true, activity: activity.filter(item => activityIsLicensed(item, new Set(config.allowedServices))) });
    } catch (err) { next(err); }
});
router.get('/general-manager/report-deliveries', authorizeFunction('manager'), async (req, res, next) => {
    try { const config = await requireGeneralManagerRead(req, res, { service: 'management_reports' }); if (!config) return; const branch = req.user.role === 'employer' ? (req.branch || null) : req.user.branch; const rows = await require('../../models/AIReportDelivery').find({ company: req.user.company, ...(branch ? { branch } : {}) }).sort({ createdAt: -1 }).limit(100).lean(); res.json({ success: true, deliveries: rows }); } catch (err) { next(err); }
});

router.get('/general-manager/approvals', authorizeFunction('manager'), async (req, res, next) => {
    try {
        const config = await requireGeneralManagerRead(req, res, { service: 'business_chat' }); if (!config) return;
        const branch = req.user.role === 'employer' ? (req.branch || null) : req.user.branch;
        const approvalQuery = { company: req.user.company, ...(branch ? { branch } : {}) };
        const approvals = await AIApproval.find(approvalQuery).sort({ createdAt: -1 }).limit(100).lean();
        res.json({ success: true, approvals });
    } catch (err) { next(err); }
});

router.post('/general-manager/approvals', authorizeFunction('manager'), aiLimiter, async (req, res, next) => {
    try {
        const config = await requireGeneralManagerRead(req, res, { service: 'business_chat' }); if (!config) return;
        const { module, operation, reason, affectedRecords = [], expectedConsequences = '', risks = '' } = req.body || {};
        if (!['inventory', 'finance', 'payroll', 'receipt', 'purchasing', 'workforce', 'other'].includes(module) || !operation || !reason) return res.status(400).json({ success: false, error: 'Module, operation and reason are required' });
        const approval = await AIApproval.create({ company: req.user.company, branch: req.user.role === 'employer' ? (req.branch || null) : (req.user.branch || null), requestedBy: req.user._id, module, operation: String(operation).slice(0, 160), reason: String(reason).slice(0, 2000), affectedRecords: Array.isArray(affectedRecords) ? affectedRecords.slice(0, 100) : [], expectedConsequences: String(expectedConsequences).slice(0, 2000), risks: String(risks).slice(0, 2000) });
        await notifyApprovalIncharge({ company: req.user.company, type: 'ai_approval', title: 'AI General Manager approval requested', message: `${operation} requires employer review.`, page: 'ai', entityType: 'AIApproval', entityId: approval._id });
        await createAIActivity(req, { action: 'approval_requested', status: 'pending', source: 'user', metadata: { approvalId: approval._id, module } });
        res.status(201).json({ success: true, approval });
    } catch (err) { next(err); }
});

router.patch('/general-manager/approvals/:id', authorize('employer'), aiLimiter, async (req, res, next) => {
    try {
        const config = await requireGeneralManagerRead(req, res, { service: 'business_chat' }); if (!config) return;
        const status = req.body?.status;
        if (!['approved', 'rejected', 'cancelled'].includes(status)) return res.status(400).json({ success: false, error: 'Invalid approval status' });
        const approval = await AIApproval.findOneAndUpdate({ _id: req.params.id, company: req.user.company, status: 'pending' }, { status, decidedBy: req.user._id, decisionReason: String(req.body?.decisionReason || '').slice(0, 1000), decidedAt: new Date() }, { new: true }).lean();
        if (!approval) return res.status(404).json({ success: false, error: 'Pending approval not found' });
        await createAIActivity(req, { action: `approval_${status}`, status: 'completed', source: 'user', metadata: { approvalId: approval._id } });
        res.json({ success: true, approval, note: 'Approval state recorded. The underlying operation still requires its normal authorised service workflow.' });
    } catch (err) { next(err); }
});

router.get('/general-manager/memory', authorize('employer'), async (req, res, next) => {
    try { const access = await requireGeneralManagerRead(req, res, { allowDisabled: true, service: 'business_context_memory' }); if (!access) return; if (!access.memoryEnabled) return res.status(423).json({ success: false, error: 'AI memory is disabled' }); const memory = await AIMemory.find({ company: req.user.company }).sort({ updatedAt: -1 }).lean(); res.json({ success: true, memory }); } catch (err) { next(err); }
});

router.put('/general-manager/memory', authorize('employer'), async (req, res, next) => {
    try {
        const access = await requireGeneralManagerRead(req, res, { allowDisabled: true, service: 'business_context_memory' }); if (!access) return;
        if (!access.memoryEnabled) return res.status(423).json({ success: false, error: 'AI memory is disabled' });
        const key = String(req.body?.key || '').trim().slice(0, 120); const value = String(req.body?.value || '').trim().slice(0, 2000); const category = req.body?.category || 'context';
        if (!key || !value || !['objective', 'rule', 'preference', 'context', 'decision'].includes(category)) return res.status(400).json({ success: false, error: 'Key, value and valid category are required' });
        const memory = await AIMemory.findOneAndUpdate({ company: req.user.company, key }, { value, category, updatedBy: req.user._id, updatedAt: new Date() }, { upsert: true, new: true, runValidators: true });
        await createAIActivity(req, { action: 'memory_updated', status: 'completed', source: 'user', metadata: { memoryId: memory._id } });
        res.json({ success: true, memory });
    } catch (err) { next(err); }
});

router.delete('/general-manager/memory/:id', authorize('employer'), async (req, res, next) => {
    try { const access = await requireGeneralManagerRead(req, res, { allowDisabled: true, service: 'business_context_memory' }); if (!access) return; const memory = await AIMemory.findOneAndDelete({ _id: req.params.id, company: req.user.company }); if (!memory) return res.status(404).json({ success: false, error: 'Memory record not found' }); await createAIActivity(req, { action: 'memory_deleted', status: 'completed', source: 'user', metadata: { memoryId: memory._id } }); res.json({ success: true }); } catch (err) { next(err); }
});

// POST /api/ai/insights — Employer
router.post('/insights', aiLimiter, authorize('employer'), async (req, res, next) => {
    try {
        // Never trust caller-supplied totals for business analysis. Build a
        // minimal, tenant-scoped snapshot from current database records.
        const overview = await dashboardService.getOverview(req);
        const companyValue = await dashboardService.getCompanyValueReport(req);
        const receipts = await Receipt.aggregate([
            { $match: { company: req.user.company, ...(req.branch ? { branch: req.branch } : {}), status: { $nin: ['cancelled', 'refunded'] }, createdAt: { $gte: new Date(Date.now() - 30 * 86400000) } } },
            { $group: { _id: null, count: { $sum: 1 }, sales: { $sum: '$totalAmount' }, paid: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'confirmed'] }, '$totalAmount', 0] } } } }
        ]);
        const accounting = await AccountingEntry.aggregate([
            { $match: { company: req.user.company, ...(req.branch ? { branch: req.branch } : {}), status: 'approved', date: { $gte: new Date(Date.now() - 30 * 86400000) } } },
            { $group: { _id: '$type', total: { $sum: '$amount' }, count: { $sum: 1 } } }
        ]);
        const result = await aiService.generateInsights(req, {
            ...overview.overview,
            companyValue: companyValue.inventory,
            receiptsLast30Days: receipts[0] || { count: 0, sales: 0, paid: 0 },
            approvedAccountingLast30Days: accounting
        });
        res.json({ success: true, ...result });
    } catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

// POST /api/ai/stock-query — Employee
router.post('/stock-query', aiLimiter, async (req, res, next) => {
    try {
        const { query } = req.body;
        if (!query) return res.status(400).json({ success: false, error: 'Query required' });

        // Scope inventory to user's branch
        const branchFilter = req.user.role === 'employer' ? (req.branch ? { branch: req.branch } : {}) : { branch: req.user.branch };
        const items = await Inventory.find({
            company: req.user.company,
            isActive: true,
            ...branchFilter
        }).select('name itemCode quantity unit location minStockLevel reorderPoint sellingPrice');

        const result = await aiService.processStockQuery(req, query, items);
        res.json({ success: true, result });
    } catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

// POST /api/ai/assist-input — Stock
router.post('/assist-input', aiLimiter, authorizeFunction('stock', 'manager'), async (req, res, next) => {
    try {
        const { inputData } = req.body;
        const existing = await Inventory.find({ company: req.user.company, isActive: true, ...(req.user.role === 'employer' ? (req.branch ? { branch: req.branch } : {}) : { branch: req.user.branch }) }).select('name itemCode category');
        const result = await aiService.assistStockInput(req, inputData, existing);
        res.json({ success: true, assistance: result });
    } catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

// POST /api/ai/voice-command
router.post('/voice-command', aiLimiter, async (req, res, next) => {
    try {
        const { transcript } = req.body;
        if (!transcript) return res.status(400).json({ success: false, error: 'Transcript required' });
        const result = await aiService.processVoiceCommand(req, transcript);
        res.json({ success: true, command: result });
    } catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

// POST /api/ai/predict — Employer/Manager
router.post('/predict', aiLimiter, authorizeFunction('manager'), async (req, res, next) => {
    try {
        const Inventory = require('../../models/Inventory');
        const match = { company: req.user.company, isActive: true };
        if (req.user.role !== 'employer') match.branch = req.user.branch;
        else if (req.branch) match.branch = req.branch;
        const stock = await Inventory.find(match).select('name quantity category').limit(1000).lean();
        const since = new Date(Date.now() - 90 * 86400000);
        const usage = await Receipt.aggregate([
            { $match: { company: req.user.company, status: 'finalized', createdAt: { $gte: since }, ...(match.branch ? { branch: match.branch } : {}) } },
            { $unwind: '$items' },
            { $group: { _id: '$items.inventoryItem', quantity: { $sum: '$items.quantity' } } }
        ]);
        const usageByItem = new Map(usage.map(row => [String(row._id), row.quantity]));
        const historicalData = stock.map(item => ({ name: item.name, category: item.category, currentStock: item.quantity, monthlyUsage: Math.round(((usageByItem.get(String(item._id)) || 0) / 3) * 100) / 100 }));
        const result = await aiService.predictInventory(req, historicalData);
        res.json({ success: true, predictions: result });
    } catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

// POST /api/ai/report — Employer
router.post('/report', aiLimiter, authorize('employer'), async (req, res, next) => {
    try {
        const { reportType, data, period } = req.body;
        const report = await aiService.generateReport(req, reportType, data, period);
        res.json({ success: true, report });
    } catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

// GET /api/ai/status
router.get('/status', (req, res) => {
    res.json({
        success: true,
        configured: aiService.isConfigured(),
        model: process.env.OPENAI_MODEL || 'gpt-4o',
        message: aiService.isConfigured() ? 'AI is active' : 'AI not configured — add OPENAI_API_KEY to .env'
    });
});

module.exports = router;
