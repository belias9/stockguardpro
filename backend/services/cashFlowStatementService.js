const CATEGORIES = ['operating', 'investing', 'financing'];
const ALL_CATEGORIES = [...CATEGORIES, 'unclassified'];
const BUILTIN_CLASSIFICATIONS = {
    '1000': 'cash', '1010': 'cash',
    '1100': 'operating', '1200': 'investing', '1300': 'operating',
    '2000': 'financing', '2100': 'operating', '2200': 'operating',
    '3000': 'financing', '3900': 'financing',
    '4000': 'operating', '4100': 'operating', '4200': 'operating',
    '5000': 'operating', '5100': 'operating', '5200': 'operating'
};

function cashFlowCategory(account) {
    if (ALL_CATEGORIES.includes(account?.cashFlowCategory)) return account.cashFlowCategory;
    const builtin = BUILTIN_CLASSIFICATIONS[String(account?.code || account?.accountCode || '')];
    if (builtin && builtin !== 'cash') return builtin;
    if (['income', 'expense'].includes(account?.type)) return 'operating';
    return 'unclassified';
}

function buildCashFlowStatement({ entries = [], cashAccountCodes = [], openingCashBalance = null, closingCashBalance = null } = {}) {
    const cashCodes = new Set(cashAccountCodes.map(String));
    const result = Object.fromEntries([...CATEGORIES, 'unclassified'].map(category => [category, { inflow: 0, outflow: 0, net: 0, journalEntries: 0 }]));
    let unclassifiedEntries = 0; let classifiedEntries = 0;
    for (const entry of entries) {
        const cashLines = (entry.lines || []).filter(line => cashCodes.has(String(line.accountCode || line.account?.code || '')));
        const cashNet = cashLines.reduce((sum, line) => sum + (Number(line.debit) || 0) - (Number(line.credit) || 0), 0);
        if (Math.abs(cashNet) < 0.005) continue;
        const cashDirection = cashNet > 0 ? 'inflow' : 'outflow';
        const counterLines = (entry.lines || []).filter(line => !cashCodes.has(String(line.accountCode || line.account?.code || '')));
        const relevant = counterLines.map(line => ({ line, amount: cashDirection === 'inflow' ? Number(line.credit) || 0 : Number(line.debit) || 0 })).filter(row => row.amount > 0);
        const totalCounterAmount = relevant.reduce((sum, row) => sum + row.amount, 0);
        const allocation = new Map();
        if (totalCounterAmount > 0) {
            for (const row of relevant) {
                const category = cashFlowCategory(row.line.account || row.line);
                allocation.set(category, (allocation.get(category) || 0) + row.amount / totalCounterAmount);
            }
        } else allocation.set('unclassified', 1);
        let classified = false;
        for (const [category, fraction] of allocation) {
            const bucket = result[category] || result.unclassified;
            const amount = Math.abs(cashNet) * fraction;
            bucket[cashDirection] += amount;
            bucket.net += cashNet * fraction;
            bucket.journalEntries++;
            if (category === 'unclassified') unclassifiedEntries++;
            else classified = true;
        }
        if (classified) classifiedEntries++;
    }
    for (const bucket of Object.values(result)) {
        bucket.inflow = Math.round(bucket.inflow * 100) / 100;
        bucket.outflow = Math.round(bucket.outflow * 100) / 100;
        bucket.net = Math.round(bucket.net * 100) / 100;
    }
    const categoryNet = CATEGORIES.reduce((sum, category) => sum + result[category].net, 0);
    const unclassifiedNet = result.unclassified.net;
    const netCashChange = Math.round((categoryNet + unclassifiedNet) * 100) / 100;
    return {
        available: cashAccountCodes.length > 0,
        method: 'Direct cash movement from posted journal entries, classified by counter-account cash-flow category.',
        categories: result,
        classifiedEntries,
        unclassifiedEntries,
        openingCashBalance: openingCashBalance === null ? null : Math.round(openingCashBalance * 100) / 100,
        netCashChange,
        closingCashBalance: closingCashBalance === null ? null : Math.round(closingCashBalance * 100) / 100,
        reconciliationDifference: openingCashBalance === null || closingCashBalance === null ? null : Math.round((openingCashBalance + netCashChange - closingCashBalance) * 100) / 100,
        openingBalanceBasis: openingCashBalance === null ? 'unavailable' : 'posted ledger balance before the reporting period; imported bank opening balances are not included unless posted to the ledger',
        limitation: 'This statement covers posted journals and configured counter-account classifications only. Unposted activity, imported bank opening balances not posted to the ledger, transfers between cash accounts and unclearly classified custom accounts can make it incomplete. Multiple counterpart categories are allocated in proportion to their journal amounts.'
    };
}

module.exports = { buildCashFlowStatement, cashFlowCategory, CATEGORIES };
