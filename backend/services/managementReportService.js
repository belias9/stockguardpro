const TEMPLATE_NAMES = ['executive', 'operations', 'financial', 'sales', 'workforce', 'inventory', 'customers', 'suppliers'];

function selectTemplateDomains(template, domains = {}) {
    const groups = {
        executive: Object.keys(domains),
        operations: ['inventory', 'workforce', 'suppliers'],
        financial: ['finance'],
        sales: ['sales'],
        workforce: ['workforce'],
        inventory: ['inventory'],
        customers: ['customers'],
        suppliers: ['suppliers']
    };
    const selected = groups[TEMPLATE_NAMES.includes(template) ? template : 'executive'];
    return Object.fromEntries(selected.filter(key => Object.prototype.hasOwnProperty.call(domains, key)).map(key => [key, domains[key]]));
}

function flattenCsvValue(label, value, rows, source, depth = 0) {
    if (rows.length >= 2500) return;
    if (value === null || value === undefined) { rows.push(['Detail', label, '', source]); return; }
    if (Array.isArray(value)) {
        if (!value.length) rows.push(['Detail', label, '', source]);
        value.slice(0, 200).forEach((item, index) => flattenCsvValue(`${label}[${index + 1}]`, item, rows, source, depth + 1));
        return;
    }
    if (typeof value === 'object') {
        if (depth >= 5) { rows.push(['Detail', label, JSON.stringify(value).slice(0, 4000), source]); return; }
        const entries = Object.entries(value);
        if (!entries.length) rows.push(['Detail', label, '', source]);
        entries.forEach(([key, item]) => flattenCsvValue(label ? `${label}.${key}` : key, item, rows, source, depth + 1));
        return;
    }
    rows.push(['Detail', label, typeof value === 'string' ? value.slice(0, 8000) : value, source]);
}

function escapeSpreadsheetCell(value) {
    let text = value === null || value === undefined ? '' : String(value);
    if (typeof value === 'string' && /^[\s]*[=+@\-\t\r]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
}

function createManagementReportCsv(report) {
    const rows = [
        ['Report', 'Company', report.platformName || 'StockGuardPro', 'Authenticated company records'],
        ['Section', 'Metric', 'Value', 'Source'],
        ['Report', 'Template', report.template, 'StockGuardPro'],
        ['Report', 'Generated at', report.generatedAt?.toISOString?.() || report.generatedAt, 'StockGuardPro'],
        ['Report', 'Period start', report.period?.start?.toISOString?.() || report.period?.start, 'Authenticated company records'],
        ['Report', 'Period end', report.period?.end?.toISOString?.() || report.period?.end, 'Authenticated company records'],
        ['Report', 'Scope', report.scope?.branch ? `Company ${report.scope.company}; branch ${report.scope.branch}` : `Company ${report.scope?.company}; all authorised branches`, 'Authenticated request scope'],
        ['Summary', 'Executive summary', report.executiveSummary, 'Licensed deterministic analysis']
    ];
    flattenCsvValue('Verified facts', report.classifications?.verifiedFacts || {}, rows, 'Licensed service analysis');
    flattenCsvValue('Calculated statistics', report.classifications?.calculatedStatistics || {}, rows, 'Licensed service analysis');
    flattenCsvValue('Predictions', report.classifications?.predictions || {}, rows, 'Forecast; not a guarantee');
    flattenCsvValue('Recommendations', report.classifications?.recommendations || [], rows, 'Management review required');
    flattenCsvValue('Findings', report.findings || [], rows, 'Review signals; not proof of cause');
    flattenCsvValue('Template domains', report.domains || {}, rows, 'Licensed domain analysis');
    flattenCsvValue('Limitations', report.limitations || [], rows, 'Analysis limitations');
    const csvRows = rows.slice(0, 2500).map(row => row.map(escapeSpreadsheetCell).join(','));
    return `\uFEFF${csvRows.join('\r\n')}`;
}

module.exports = { TEMPLATE_NAMES, selectTemplateDomains, createManagementReportCsv, escapeSpreadsheetCell };
