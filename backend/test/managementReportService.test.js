const { TEMPLATE_NAMES, selectTemplateDomains, createManagementReportCsv } = require('../services/managementReportService');

describe('management report templates and spreadsheet export', () => {
    test('provides specialized licensed domains for every report template', () => {
        const domains = { finance: {}, sales: {}, inventory: {}, workforce: {}, customers: {}, suppliers: {} };
        expect(TEMPLATE_NAMES).toEqual(expect.arrayContaining(['executive', 'operations', 'financial', 'sales', 'inventory', 'workforce', 'customers', 'suppliers']));
        expect(selectTemplateDomains('sales', domains)).toEqual({ sales: {} });
        expect(selectTemplateDomains('financial', domains)).toEqual({ finance: {} });
        expect(selectTemplateDomains('operations', domains)).toEqual({ inventory: {}, workforce: {}, suppliers: {} });
        expect(selectTemplateDomains('unknown', domains)).toEqual(domains);
    });

    test('flattens nested values, bounds output and neutralizes spreadsheet formulas', () => {
        const csv = createManagementReportCsv({
            template: 'sales', generatedAt: new Date('2026-12-01T00:00:00Z'),
            period: { start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z') },
            scope: { company: 'company-1', branch: 'branch-1' }, executiveSummary: '=HYPERLINK("https://example.test")',
            classifications: { verifiedFacts: { confirmedReceipts: 4 }, calculatedStatistics: { revenue: 1200 }, recommendations: [{ action: '+SUM(A1:A2)' }] },
            findings: [{ title: 'Discount check', summary: 'Review, "then decide".' }], domains: { sales: { topProducts: [{ name: 'Rice', revenue: 1200 }] } }, limitations: []
        });
        expect(csv.charCodeAt(0)).toBe(0xFEFF);
        expect(csv).toContain("'=HYPERLINK(");
        expect(csv).toContain("'+SUM(A1:A2)");
        expect(csv).toContain('Template domains');
        expect(csv).toContain('sales.topProducts[1].name');
        expect(csv).toContain('"Review, ""then decide""."');
    });
});
