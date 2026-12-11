const LedgerAccount = require('../models/LedgerAccount');
const JournalEntry = require('../models/JournalEntry');
const FiscalPeriod = require('../models/FiscalPeriod');
const BankAccount = require('../models/BankAccount');
const BankReconciliation = require('../models/BankReconciliation');

const DEFAULT_ACCOUNTS = [
    { code: '1000', name: 'Cash on Hand', type: 'asset', cashFlowCategory: 'unclassified' },
    { code: '1010', name: 'Bank', type: 'asset', cashFlowCategory: 'unclassified' },
    { code: '1100', name: 'Accounts Receivable', type: 'asset', cashFlowCategory: 'operating' },
    { code: '1200', name: 'Loans Receivable', type: 'asset', cashFlowCategory: 'investing' },
    { code: '1300', name: 'Inventory Asset', type: 'asset', cashFlowCategory: 'operating' },
    { code: '2000', name: 'Loans Payable', type: 'liability', cashFlowCategory: 'financing' },
    { code: '2200', name: 'Accounts Payable', type: 'liability', cashFlowCategory: 'operating' },
    { code: '2100', name: 'Tax Payable', type: 'liability', cashFlowCategory: 'operating' },
    { code: '3000', name: 'Owner Equity', type: 'equity', cashFlowCategory: 'financing' },
    { code: '3900', name: 'Retained Earnings', type: 'equity', cashFlowCategory: 'financing' },
    { code: '4000', name: 'Sales Income', type: 'income', cashFlowCategory: 'operating' },
    { code: '4100', name: 'Other Income', type: 'income', cashFlowCategory: 'operating' },
    { code: '4200', name: 'Foreign Exchange Gain', type: 'income', cashFlowCategory: 'operating' },
    { code: '5000', name: 'Operating Expenses', type: 'expense', cashFlowCategory: 'operating' },
    { code: '5100', name: 'Cost of Goods Sold', type: 'expense', cashFlowCategory: 'operating' },
    { code: '5200', name: 'Foreign Exchange Loss', type: 'expense', cashFlowCategory: 'operating' }
];

const SOURCE_POSTINGS = {
    income: [['1000', 'debit'], ['4100', 'credit']],
    expense: [['5000', 'debit'], ['1000', 'credit']],
    credit_sale: [['1100', 'debit'], ['4000', 'credit']],
    credit_payment: [['1000', 'debit'], ['1100', 'credit']],
    loan_received: [['1000', 'debit'], ['2000', 'credit']],
    loan_repayment: [['2000', 'debit'], ['1000', 'credit']],
    loan_issued: [['1200', 'debit'], ['1000', 'credit']],
    loan_recovered: [['1000', 'debit'], ['1200', 'credit']]
};

async function ensureDefaultAccounts(companyId) {
    try {
        await LedgerAccount.bulkWrite(DEFAULT_ACCOUNTS.map(account => ({
            updateOne: {
                filter: { company: companyId, code: account.code },
                update: { $setOnInsert: { ...account, company: companyId, isSystem: true, isActive: true } },
                upsert: true
            }
        })), { ordered: false });
    } catch (err) {
        if (err.code !== 11000 && !err.writeErrors?.every(writeError => writeError.code === 11000)) throw err;
    }
    return LedgerAccount.find({ company: companyId, isActive: true }).sort({ code: 1 });
}

function assertBalanced(lines) {
    if (!Array.isArray(lines) || lines.length < 2) throw Object.assign(new Error('A journal entry needs at least two lines'), { status: 400 });
    let debit = 0;
    let credit = 0;
    for (const line of lines) {
        const d = Number(line.debit || 0);
        const c = Number(line.credit || 0);
        if (!Number.isFinite(d) || !Number.isFinite(c) || d < 0 || c < 0 || (d > 0) === (c > 0)) {
            throw Object.assign(new Error('Each journal line must have one positive debit or credit amount'), { status: 400 });
        }
        debit += Math.round(d * 100);
        credit += Math.round(c * 100);
    }
    if (debit <= 0 || debit !== credit) throw Object.assign(new Error('Journal entry debits must equal credits'), { status: 400 });
    return { totalDebit: debit / 100, totalCredit: credit / 100 };
}

async function assertPeriodOpen(company, date) {
    const value = new Date(date);
    if (Number.isNaN(value.getTime())) throw Object.assign(new Error('Accounting date is invalid'), { status: 400 });
    const closedPeriod = await FiscalPeriod.findOne({ company, status: 'closed', startDate: { $lte: value }, endDate: { $gte: value } }).select('_id name').lean();
    if (closedPeriod) throw Object.assign(new Error(`Accounting period "${closedPeriod.name}" is closed`), { status: 423 });
    const LedgerSession = require('../models/LedgerSession');
    const day = new Date(value); day.setUTCHours(0, 0, 0, 0); const next = new Date(day); next.setUTCDate(next.getUTCDate() + 1);
    const closedSession = await LedgerSession.findOne({ company, status: 'closed', date: { $gte: day, $lt: next } }).select('_id date').lean();
    if (closedSession) throw Object.assign(new Error('The daily ledger session is closed'), { status: 423 });
}

function buildReversalLines(lines, originalId) {
    return lines.map(line => ({ account: line.account, accountCode: line.accountCode, accountName: line.accountName, debit: line.credit, credit: line.debit, description: `Reversal of ${originalId}` }));
}

function buildPeriodClosingLines(incomeRows, periodName) {
    const lines = incomeRows.map(row => {
        const net = row.account.type === 'income' ? Number(row.credit || 0) - Number(row.debit || 0) : Number(row.debit || 0) - Number(row.credit || 0);
        return { accountCode: row.account.code, debit: row.account.type === 'income' ? Math.max(0, net) : 0, credit: row.account.type === 'expense' ? Math.max(0, net) : 0, description: `Close ${periodName}` };
    }).filter(line => line.debit > 0 || line.credit > 0);
    const income = incomeRows.filter(row => row.account.type === 'income').reduce((sum, row) => sum + Number(row.credit || 0) - Number(row.debit || 0), 0);
    const expenses = incomeRows.filter(row => row.account.type === 'expense').reduce((sum, row) => sum + Number(row.debit || 0) - Number(row.credit || 0), 0);
    const netIncome = Math.round((income - expenses) * 100) / 100;
    if (Math.abs(netIncome) >= 0.005) lines.push({ accountCode: '3900', debit: netIncome < 0 ? Math.abs(netIncome) : 0, credit: netIncome > 0 ? netIncome : 0, description: `Retained earnings for ${periodName}` });
    return { lines, income: Math.round(income * 100) / 100, expenses: Math.round(expenses * 100) / 100, netIncome };
}

async function createJournalEntry({ company, branch, entryDate, memo, reference = '', lines, createdBy, source = 'manual', sourceAccountingEntry = null, sourceFiscalPeriod = null, status = 'posted', approvedBy = null }) {
    await assertPeriodOpen(company, entryDate);
    const totals = assertBalanced(lines);
    const sourceLines = String(memo || '').includes('foreign-currency revaluation') ? lines.map(line => {
        const code = String(line.accountCode || '').trim().toUpperCase();
        const hasCustomerAssetDebit = lines.some(other => String(other.accountCode || '').toUpperCase() === '1100' && Number(other.debit) > 0);
        const hasSupplierLiabilityDebit = lines.some(other => String(other.accountCode || '').toUpperCase() === '2200' && Number(other.debit) > 0);
        if (code === '5200' && Number(line.credit) > 0 && hasCustomerAssetDebit) return { ...line, accountCode: '4200' };
        if (code === '1100' && Number(line.credit) > 0 && hasSupplierLiabilityDebit) return { ...line, accountCode: '4200' };
        return line;
    }) : lines;
    const accounts = await LedgerAccount.find({ company, code: { $in: [...new Set(sourceLines.map(line => String(line.accountCode || '').trim().toUpperCase()))] }, isActive: true });
    const byCode = new Map(accounts.map(account => [account.code, account]));
    const normalizedLines = sourceLines.map(line => {
        const account = byCode.get(String(line.accountCode || '').trim().toUpperCase());
        if (!account) throw Object.assign(new Error(`Active account not found: ${line.accountCode}`), { status: 400 });
        return {
            account: account._id, accountCode: account.code, accountName: account.name,
            debit: Math.round(Number(line.debit || 0) * 100) / 100,
            credit: Math.round(Number(line.credit || 0) * 100) / 100,
            description: String(line.description || '').trim().slice(0, 250)
        };
    });
    const entry = await JournalEntry.create({ company, branch, entryDate: new Date(entryDate), memo, reference, lines: normalizedLines, ...totals, createdBy, source, sourceAccountingEntry, sourceFiscalPeriod, status, approvedBy, approvedAt: approvedBy ? new Date() : null });
    return entry;
}

async function reverseJournalEntry({ company, branch, originalId, reason, createdBy }) {
    const JournalEntry = require('../models/JournalEntry');
    const original = await JournalEntry.findOne({ _id: originalId, company, status: 'posted' });
    if (!original) throw Object.assign(new Error('Posted journal entry not found'), { status: 404 });
    if (branch && String(original.branch) !== String(branch)) throw Object.assign(new Error('Journal entry is outside your branch'), { status: 403 });
    if (original.reversedBy) throw Object.assign(new Error('This entry has already been reversed'), { status: 409 });
    const cleanReason = String(reason || '').trim();
    if (cleanReason.length < 5) throw Object.assign(new Error('A reversal reason of at least five characters is required'), { status: 400 });
    await assertPeriodOpen(company, new Date());
    try {
        const reversal = await JournalEntry.create({
            company: original.company, branch: original.branch, entryDate: new Date(), memo: `Reversal: ${original.memo}`,
            reference: original.reference ? `REV-${original.reference}`.slice(0, 120) : `REV-${original._id}`,
            source: 'reversal', reversalOf: original._id, reversalReason: cleanReason,
            lines: buildReversalLines(original.lines, original._id),
            totalDebit: original.totalCredit, totalCredit: original.totalDebit, createdBy, approvedBy: createdBy, approvedAt: new Date(), status: 'posted'
        });
        original.reversedBy = reversal._id;
        await original.save();
        return { original, reversal };
    } catch (err) {
        if (err.code === 11000) throw Object.assign(new Error('This entry has already been reversed'), { status: 409 });
        throw err;
    }
}

async function postAccountingEntry(entry, actorId) {
    if (entry.status !== 'approved') return null;
    await assertPeriodOpen(entry.company, entry.date);
    const existing = await JournalEntry.findOne({ company: entry.company, sourceAccountingEntry: entry._id });
    if (existing) return existing;
    const posting = SOURCE_POSTINGS[entry.type];
    if (!posting) throw new Error(`No ledger posting rule for accounting type: ${entry.type}`);
    const accounts = await ensureDefaultAccounts(entry.company);
    const byCode = new Map(accounts.map(account => [account.code, account]));
    const amount = Math.round(Number(entry.amount) * 100) / 100;
    const lines = posting.map(([accountCode, side]) => ({
        accountCode,
        debit: side === 'debit' ? amount : 0,
        credit: side === 'credit' ? amount : 0,
        description: entry.counterparty || entry.category
    }));
    try {
        return await JournalEntry.create({
            company: entry.company, branch: entry.branch, entryDate: entry.date,
            memo: entry.description || `${entry.category}: ${entry.counterparty || entry.type}`,
            reference: entry.reference, source: 'accounting_entry', sourceAccountingEntry: entry._id,
            lines: lines.map(line => ({ ...line, account: byCode.get(line.accountCode)._id, accountName: byCode.get(line.accountCode).name })),
            totalDebit: amount, totalCredit: amount, createdBy: actorId || entry.createdBy
        });
    } catch (err) {
        if (err.code === 11000) return JournalEntry.findOne({ company: entry.company, sourceAccountingEntry: entry._id });
        throw err;
    }
}

async function postReceipt(receipt) {
    if (receipt.status !== 'finalized' || receipt.paymentStatus !== 'confirmed') return null;
    await assertPeriodOpen(receipt.company, receipt.cashierConfirmation?.confirmedAt || receipt.updatedAt || new Date());
    const existing = await JournalEntry.findOne({ company: receipt.company, sourceReceipt: receipt._id });
    if (existing) return existing;
    const accounts = await ensureDefaultAccounts(receipt.company);
    const byCode = new Map(accounts.map(account => [account.code, account]));
    const lines = buildReceiptJournalLines(receipt);
    const expectedTypes = { '1000': 'asset', '1010': 'asset', '1100': 'asset', '4000': 'income', '5100': 'expense', '1300': 'asset' };
    for (const line of lines) {
        const account = byCode.get(line.accountCode);
        const expectedType = expectedTypes[line.accountCode] || 'liability';
        if (!account || account.type !== expectedType) throw Object.assign(new Error(`Ledger account ${line.accountCode} is not configured as ${expectedType}`), { status: 400 });
    }
    if (!lines.length) return null;
    const totals = assertBalanced(lines);
    try {
        return await JournalEntry.create({
            company: receipt.company, branch: receipt.branch, entryDate: receipt.cashierConfirmation?.confirmedAt || receipt.updatedAt || new Date(),
            memo: `Sale ${receipt.receiptId}`, reference: receipt.receiptId, source: 'receipt', sourceReceipt: receipt._id,
            lines: lines.map(line => ({ ...line, account: byCode.get(line.accountCode)._id, accountName: byCode.get(line.accountCode).name })),
            ...totals, createdBy: receipt.cashierConfirmation?.confirmedBy || receipt.soldBy, approvedBy: receipt.cashierConfirmation?.confirmedBy || receipt.soldBy, approvedAt: receipt.cashierConfirmation?.confirmedAt || new Date()
        });
    } catch (err) {
        if (err.code === 11000) return JournalEntry.findOne({ company: receipt.company, sourceReceipt: receipt._id });
        throw err;
    }
}

function buildReceiptJournalLines(receipt) {
    const amount = Math.round(Number(receipt.totalAmount || 0) * 100) / 100;
    const inclusiveTax = (receipt.items || []).reduce((sum, item) => sum + (item.taxInclusive ? Number(item.tax || 0) : 0), 0);
    const taxableSales = Math.max(0, Math.round((Number(receipt.subtotal || 0) - Number(receipt.totalDiscount || 0) - inclusiveTax) * 100) / 100);
    const tax = Math.max(0, Math.round(Number(receipt.totalTax || 0) * 100) / 100);
    const cost = Math.max(0, Math.round(Number(receipt.totalCost || 0) * 100) / 100);
    const cashCode = receipt.paymentMethod === 'credit' ? '1100' : ['card', 'bank_transfer', 'mobile_money'].includes(receipt.paymentMethod) ? '1010' : '1000';
    const lines = [];
    if (amount > 0) lines.push({ accountCode: cashCode, debit: amount, credit: 0, description: `Receipt ${receipt.receiptId}` });
    if (taxableSales > 0) lines.push({ accountCode: '4000', debit: 0, credit: taxableSales, description: `Receipt ${receipt.receiptId}` });
    const taxByAccount = new Map();
    for (const item of receipt.items || []) {
        const itemTax = Number(item.tax || 0);
        if (itemTax > 0) {
            const code = String(item.taxAccountCode || '2100').toUpperCase();
            taxByAccount.set(code, (taxByAccount.get(code) || 0) + itemTax);
        }
    }
    if (!taxByAccount.size && tax > 0) taxByAccount.set('2100', tax);
    for (const [accountCode, amountForAccount] of taxByAccount) lines.push({ accountCode, debit: 0, credit: Math.round(amountForAccount * 100) / 100, description: `Tax on receipt ${receipt.receiptId}` });
    if (cost > 0) {
        lines.push({ accountCode: '5100', debit: cost, credit: 0, description: `Cost of goods sold ${receipt.receiptId}` });
        lines.push({ accountCode: '1300', debit: 0, credit: cost, description: `Inventory relieved ${receipt.receiptId}` });
    }
    return lines;
}

async function postSalary(salary) {
    if (!salary || salary.payment?.status !== 'paid' || Number(salary.netSalary || 0) <= 0) return null;
    const existing = await JournalEntry.findOne({ company: salary.company, sourceSalary: salary._id });
    if (existing) return existing;
    await assertPeriodOpen(salary.company, salary.payment.paidAt || new Date());
    const accounts = await ensureDefaultAccounts(salary.company);
    const byCode = new Map(accounts.map(account => [account.code, account]));
    const amount = Math.round(Number(salary.netSalary) * 100) / 100;
    try {
        return await JournalEntry.create({ company: salary.company, branch: salary.branch, entryDate: salary.payment.paidAt || new Date(), memo: `Salary ${salary.period}`, reference: `SAL-${salary._id}`, source: 'salary', sourceSalary: salary._id, lines: [{ account: byCode.get('5000')._id, accountCode: '5000', accountName: byCode.get('5000').name, debit: amount, credit: 0, description: `Salary expense ${salary.period}` }, { account: byCode.get('1000')._id, accountCode: '1000', accountName: byCode.get('1000').name, debit: 0, credit: amount, description: `Salary paid ${salary.period}` }], totalDebit: amount, totalCredit: amount, createdBy: salary.payment.paidBy || salary.generatedBy, approvedBy: salary.payment.paidBy || salary.generatedBy, approvedAt: new Date() });
    } catch (err) { if (err.code === 11000) return JournalEntry.findOne({ company: salary.company, sourceSalary: salary._id }); throw err; }
}

async function closeFiscalPeriod({ company, periodId, closedBy, reason }) {
    const period = await FiscalPeriod.findOne({ _id: periodId, company, status: 'open' });
    if (!period) throw Object.assign(new Error('Open fiscal period not found'), { status: 404 });
    const pendingJournal = await JournalEntry.exists({ company, status: 'pending', entryDate: { $gte: period.startDate, $lte: period.endDate } });
    if (pendingJournal) throw Object.assign(new Error('Resolve pending journal approvals before closing this period'), { status: 409 });
    const accounts = await ensureDefaultAccounts(company);
    const byId = new Map(accounts.map(account => [String(account._id), account]));
    const byCode = new Map(accounts.map(account => [account.code, account]));
    const rows = await JournalEntry.aggregate([
        { $match: { company: period.company, status: 'posted', entryDate: { $gte: period.startDate, $lte: period.endDate } } },
        { $unwind: '$lines' },
        { $group: { _id: '$lines.account', debit: { $sum: '$lines.debit' }, credit: { $sum: '$lines.credit' } } }
    ]);
    const incomeRows = rows.map(row => ({ ...row, account: byId.get(String(row._id)) })).filter(row => ['income', 'expense'].includes(row.account?.type));
    const closing = buildPeriodClosingLines(incomeRows, period.name);
    const branches = await JournalEntry.distinct('branch', { company, status: 'posted', entryDate: { $gte: period.startDate, $lte: period.endDate } });
    let closingJournal = null;
    if (closing.lines.length && branches.length) {
        closingJournal = await createJournalEntry({ company, branch: branches[0], entryDate: period.endDate, memo: `Close fiscal period: ${period.name}`, reference: `CLOSE-${period._id}`, lines: closing.lines, createdBy: closedBy, source: 'year_end_close', sourceFiscalPeriod: period._id, approvedBy: closedBy });
    }
    period.status = 'closed';
    period.closedAt = new Date();
    period.closedBy = closedBy;
    period.closeReason = reason;
    period.retainedEarningsJournal = closingJournal?._id || null;
    period.closingSummary = { income: closing.income, expenses: closing.expenses, netIncome: closing.netIncome, branchesClosed: branches.length };
    await period.save();
    return { period, closingJournal };
}

async function reconcileBankStatement({ company, branchId, bankAccountId, statementStart, statementEnd, openingBalance, closingBalance, journalEntryIds = [], statementLines, notes = '', userId }) {
    if (!company || !bankAccountId || !Number.isFinite(new Date(statementStart).getTime()) || !Number.isFinite(new Date(statementEnd).getTime()) || new Date(statementEnd) < new Date(statementStart) || !Number.isFinite(Number(openingBalance)) || !Number.isFinite(Number(closingBalance)) || !Array.isArray(journalEntryIds)) throw Object.assign(new Error('Valid company, account, statement dates, balances, and journal selections are required'), { status: 400 });
    if (statementLines !== undefined && !Array.isArray(statementLines)) throw Object.assign(new Error('Statement lines must be an array'), { status: 400 });
    if (Array.isArray(statementLines) && statementLines.length > 5000) throw Object.assign(new Error('A reconciliation cannot contain more than 5,000 statement lines'), { status: 400 });
    const account = await BankAccount.findOne({ _id: bankAccountId, company, ...(branchId ? { branch: branchId } : {}), isActive: true });
    if (!account) throw Object.assign(new Error('Bank account not found'), { status: 404 });
    const lines = Array.isArray(statementLines) ? statementLines.map(line => ({ date: new Date(line.date), description: String(line.description || '').slice(0, 300), reference: String(line.reference || '').slice(0, 120), amount: Number(line.amount), matchedJournalEntry: line.matchedJournalEntry || null, matchMethod: line.matchMethod === 'manual' ? 'manual' : 'automatic' })) : [];
    if (lines.some(line => !Number.isFinite(line.date.getTime()) || !Number.isFinite(line.amount) || line.date < statementStart || line.date > statementEnd)) throw Object.assign(new Error('Statement lines must have valid dates inside the statement period and finite amounts'), { status: 400 });
    const lineEntryIds = lines.map(line => line.matchedJournalEntry).filter(Boolean).map(String);
    if (new Set(lineEntryIds).size !== lineEntryIds.length) throw Object.assign(new Error('A journal entry cannot be matched to multiple statement lines'), { status: 400 });
    const selectedIds = [...new Set([...journalEntryIds.map(String), ...lineEntryIds])];
    const entries = await JournalEntry.find({ _id: { $in: selectedIds }, company, status: 'posted', entryDate: { $gte: statementStart, $lte: statementEnd }, 'lines.account': account.ledgerAccount }).select('_id lines');
    if (entries.length !== selectedIds.length) throw Object.assign(new Error('Every matched journal must be posted, in range, and use this bank ledger account'), { status: 400 });
    const entriesById = new Map(entries.map(entry => [String(entry._id), entry]));
    for (const line of lines.filter(row => row.matchedJournalEntry)) {
        const entry = entriesById.get(String(line.matchedJournalEntry));
        if (!entry.entryDate || Math.abs(new Date(entry.entryDate).getTime() - line.date.getTime()) > 86400000) throw Object.assign(new Error('A matched journal must be dated within one day of its statement line'), { status: 400 });
        const movement = entry.lines.filter(item => String(item.account) === String(account.ledgerAccount)).reduce((sum, item) => sum + Number(item.debit || 0) - Number(item.credit || 0), 0);
        if (Math.abs(movement - line.amount) >= 0.01) throw Object.assign(new Error('A matched journal amount does not agree with its statement line'), { status: 400 });
        if (line.matchMethod !== 'manual' && line.reference && entry.reference && line.reference !== entry.reference) throw Object.assign(new Error('A matched journal reference does not agree with its statement line'), { status: 400 });
    }
    const matchedMovement = Math.round(entries.reduce((sum, entry) => sum + entry.lines.filter(line => String(line.account) === String(account.ledgerAccount)).reduce((value, line) => value + line.debit - line.credit, 0), 0) * 100) / 100;
    const difference = Math.round((Number(closingBalance) - Number(openingBalance) - matchedMovement) * 100) / 100;
    const unmatchedStatementLines = lines.filter(line => !line.matchedJournalEntry).length;
    const statementMovement = Math.round(lines.reduce((sum, line) => sum + line.amount, 0) * 100) / 100;
    const statementDifference = statementLines === undefined ? 0 : Math.round((Number(closingBalance) - Number(openingBalance) - statementMovement) * 100) / 100;
    const reconciled = Math.abs(difference) < 0.01 && Math.abs(statementDifference) < 0.01 && unmatchedStatementLines === 0;
    const reconciliation = await BankReconciliation.findOneAndUpdate({ company, bankAccount: account._id, statementStart, statementEnd }, { $set: { openingBalance, closingBalance, journalEntries: selectedIds, ...(statementLines === undefined ? {} : { statementLines: lines, statementMovement, statementDifference, unmatchedStatementLines }), matchedMovement, difference, notes, status: reconciled ? 'reconciled' : 'draft', reconciledBy: reconciled ? userId : null, reconciledAt: reconciled ? new Date() : null } }, { upsert: true, new: true, setDefaultsOnInsert: true });
    if (reconciled) await JournalEntry.updateMany({ _id: { $in: selectedIds }, company }, { $set: { reconciledAt: new Date(), reconciliation: reconciliation._id } });
    return Object.assign(reconciliation, { unmatchedStatementLines, statementMovement, statementDifference });
}

module.exports = { DEFAULT_ACCOUNTS, SOURCE_POSTINGS, ensureDefaultAccounts, assertBalanced, assertPeriodOpen, buildReversalLines, buildPeriodClosingLines, buildReceiptJournalLines, createJournalEntry, reverseJournalEntry, postAccountingEntry, postReceipt, postSalary, closeFiscalPeriod, reconcileBankStatement };
