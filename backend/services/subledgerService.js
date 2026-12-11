const SubledgerEntry = require('../models/SubledgerEntry');
const ExchangeRate = require('../models/ExchangeRate');

function cents(value) { return Math.round(Number(value) * 100) / 100; }
function entryBalance(partyType, debit, credit) { return cents(partyType === 'customer' ? Number(debit || 0) - Number(credit || 0) : Number(credit || 0) - Number(debit || 0)); }

async function getRate({ company, date, fromCurrency, toCurrency }) {
    if (fromCurrency === toCurrency) return 1;
    const row = await ExchangeRate.findOne({ company, fromCurrency, toCurrency, date: { $lte: date } }).sort({ date: -1 }).lean();
    if (!row) throw Object.assign(new Error(`No exchange rate for ${fromCurrency}/${toCurrency} on or before ${new Date(date).toISOString().slice(0, 10)}`), { status: 400 });
    return row.rate;
}

async function createEntry(data) {
    const originalAmount = cents(data.originalAmount);
    const exchangeRate = Number(data.exchangeRate || 1);
    const baseAmount = cents(originalAmount * exchangeRate);
    return SubledgerEntry.create({ ...data, originalAmount, exchangeRate, baseAmount, debit: data.debit ? baseAmount : 0, credit: data.credit ? baseAmount : 0 });
}

function agingBucket(days) { if (days <= 0) return 'current'; if (days <= 30) return '1_30'; if (days <= 60) return '31_60'; if (days <= 90) return '61_90'; return '90_plus'; }

function calculateRevaluation(rows, closingRate) {
    const rate = Number(closingRate);
    if (!Number.isFinite(rate) || rate <= 0) throw Object.assign(new Error('Closing exchange rate must be positive'), { status: 400 });
    return rows.map(row => {
        const foreignBalance = cents(row.debit - row.credit);
        const closingBase = cents(foreignBalance * rate);
        return { partyKey: row.partyKey, partyName: row.partyName, currency: row.currency, foreignBalance, recordedBase: cents(row.baseBalance), closingBase, adjustment: cents(closingBase - row.baseBalance) };
    }).filter(row => Math.abs(row.adjustment) >= 0.01);
}

async function getAging({ company, partyType, branch, asOf = new Date() }) {
    const rows = await SubledgerEntry.find({ company, partyType, ...(branch ? { branch } : {}), date: { $lte: asOf } }).populate('customer', 'name phone').sort({ date: 1 }).lean();
    const byParty = new Map();
    for (const row of rows) {
        const key = row.partyType === 'customer' ? String(row.customer?._id || row.reference || 'unknown') : row.supplierReference || row.supplierName || 'unknown';
        const name = row.partyType === 'customer' ? (row.customer?.name || 'Unknown customer') : (row.supplierName || 'Unknown supplier');
        const item = byParty.get(key) || { key, name, partyType, current: 0, '1_30': 0, '31_60': 0, '61_90': 0, '90_plus': 0, balance: 0 };
        const amount = entryBalance(partyType, row.debit, row.credit);
        const days = row.dueDate ? Math.floor((new Date(asOf) - new Date(row.dueDate)) / 86400000) : 0;
        item[agingBucket(days)] = cents(item[agingBucket(days)] + amount); item.balance = cents(item.balance + amount); byParty.set(key, item);
    }
    return [...byParty.values()].filter(row => Math.abs(row.balance) >= 0.01);
}

module.exports = { cents, entryBalance, getRate, createEntry, agingBucket, getAging, calculateRevaluation };
