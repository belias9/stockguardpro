function splitCsvRow(row, delimiter = ',') {
    const values = []; let value = ''; let quoted = false;
    for (let index = 0; index < row.length; index++) {
        const character = row[index];
        if (character === '"' && quoted && row[index + 1] === '"') { value += '"'; index++; }
        else if (character === '"') quoted = !quoted;
        else if (character === delimiter && !quoted) { values.push(value.trim()); value = ''; }
        else value += character;
    }
    if (quoted) throw Object.assign(new Error('CSV contains an unclosed quoted field'), { status: 400 });
    values.push(value.trim());
    return values;
}

function parseDate(value) {
    const text = String(value || '').trim();
    const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
    if (iso) return new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])));
    const european = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
    if (european) return new Date(Date.UTC(Number(european[3]), Number(european[2]) - 1, Number(european[1])));
    return new Date(NaN);
}

function parseAmount(value) {
    let text = String(value ?? '').trim().replace(/[\s\u00a0]/g, '');
    if (!text) return NaN;
    const negativeParentheses = /^\(.*\)$/.test(text);
    text = text.replace(/[()]/g, '').replace(/[^\d,.-]/g, '');
    const comma = text.lastIndexOf(','); const dot = text.lastIndexOf('.');
    if (comma >= 0 && dot >= 0) {
        const decimal = comma > dot ? ',' : '.'; const thousands = decimal === ',' ? '.' : ',';
        text = text.split(thousands).join('');
        if (decimal === ',') text = text.replace(',', '.');
    } else if (comma >= 0) {
        const trailing = text.length - comma - 1;
        text = trailing > 0 && trailing <= 2 ? text.replace(',', '.') : text.replace(/,/g, '');
    }
    const amount = Number(text);
    return Number.isFinite(amount) ? (negativeParentheses ? -Math.abs(amount) : amount) : NaN;
}

function parseStatementCsv(csvText, { maxRows = 5000 } = {}) {
    const lines = String(csvText || '').replace(/^\uFEFF/, '').split(/\r?\n/).filter(line => line.trim());
    if (lines.length < 2) throw Object.assign(new Error('CSV must include a header and at least one statement line'), { status: 400 });
    if (lines.length - 1 > maxRows) throw Object.assign(new Error(`CSV cannot exceed ${maxRows} statement lines`), { status: 400 });
    const delimiter = (lines[0].match(/;/g) || []).length > (lines[0].match(/,/g) || []).length ? ';' : ',';
    const headers = splitCsvRow(lines[0], delimiter).map(value => value.toLowerCase().replace(/\s+/g, ' ').trim());
    const findColumn = (...names) => names.map(name => headers.indexOf(name)).find(index => index >= 0);
    const dateIndex = findColumn('date', 'transaction date', 'value date');
    const amountIndex = findColumn('amount', 'value', 'transaction amount');
    const debitIndex = findColumn('debit', 'withdrawal', 'money out');
    const creditIndex = findColumn('credit', 'deposit', 'money in');
    const descriptionIndex = findColumn('description', 'memo', 'details', 'narrative');
    const referenceIndex = findColumn('reference', 'ref', 'transaction id', 'transaction reference');
    if (dateIndex === undefined || (amountIndex === undefined && debitIndex === undefined && creditIndex === undefined)) throw Object.assign(new Error('CSV needs a date and amount column, or date plus debit/credit columns'), { status: 400 });
    const result = [];
    for (let rowIndex = 1; rowIndex < lines.length; rowIndex++) {
        const values = splitCsvRow(lines[rowIndex], delimiter);
        const date = parseDate(values[dateIndex]);
        const debit = debitIndex === undefined || !values[debitIndex] ? 0 : parseAmount(values[debitIndex]);
        const credit = creditIndex === undefined || !values[creditIndex] ? 0 : parseAmount(values[creditIndex]);
        const amount = amountIndex !== undefined ? parseAmount(values[amountIndex]) : credit - debit;
        if (!Number.isFinite(date.getTime()) || !Number.isFinite(amount) || (debitIndex !== undefined && !Number.isFinite(debit)) || (creditIndex !== undefined && !Number.isFinite(credit))) {
            throw Object.assign(new Error(`CSV row ${rowIndex + 1} has an invalid date or amount`), { status: 400 });
        }
        result.push({ date, amount: Math.round(amount * 100) / 100, description: String(values[descriptionIndex] || '').slice(0, 300), reference: String(values[referenceIndex] || '').slice(0, 120), matchedJournalEntry: null });
    }
    return result;
}

function findStatementMatches(line, entries, bankLedgerAccount, usedJournalIds = new Set()) {
    return (entries || []).filter(entry => {
        const id = String(entry._id);
        if (usedJournalIds.has(id)) return false;
        const movement = (entry.lines || []).filter(item => String(item.account) === String(bankLedgerAccount)).reduce((sum, item) => sum + Number(item.debit || 0) - Number(item.credit || 0), 0);
        return Math.abs(movement - line.amount) < 0.01;
    });
}

function matchStatementLine(line, entries, usedJournalIds = new Set()) {
    const candidates = findStatementMatches(line, entries, line.bankLedgerAccount, usedJournalIds);
    const match = candidates.find(entry => !line.reference || String(entry.reference || '').trim() === line.reference);
    if (!match) return null;
    usedJournalIds.add(String(match._id));
    return match._id;
}

module.exports = { splitCsvRow, parseDate, parseAmount, parseStatementCsv, findStatementMatches, matchStatementLine };
