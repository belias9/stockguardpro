/*
 * Read-only management smoke/load check.
 * Run with: AI_LOAD_URLS=http://127.0.0.1:5000/api/ai/general-manager/status,http://127.0.0.1:5000/api/ai/general-manager/overview AI_LOAD_TOKEN=... node scripts/ai-load-smoke.js
 * This intentionally calls only read endpoints and never mutates business data.
 */
const urls = String(process.env.AI_LOAD_URLS || process.env.AI_LOAD_URL || '').split(',').map(value => value.trim()).filter(Boolean);
const token = process.env.AI_LOAD_TOKEN;
const concurrency = Math.max(1, Math.min(Number(process.env.AI_LOAD_CONCURRENCY || 10), 100));
const rounds = Math.max(1, Math.min(Number(process.env.AI_LOAD_ROUNDS || 1), 20));
if (!urls.length || !token) {
    console.error('AI_LOAD_URLS (or AI_LOAD_URL) and AI_LOAD_TOKEN are required');
    process.exitCode = 2;
} else {
    const started = Date.now();
    const requests = Array.from({ length: rounds }, () => urls).flat();
    Promise.all(Array.from({ length: concurrency }, async (_, worker) => {
        const results = [];
        for (let index = worker; index < requests.length; index += concurrency) {
            const url = requests[index]; const begin = Date.now();
            try { const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30000) }); results.push({ worker, url, status: response.status, elapsedMs: Date.now() - begin }); }
            catch (error) { results.push({ worker, url, status: 0, error: error.message, elapsedMs: Date.now() - begin }); }
        }
        return results;
    })).then(chunks => {
        const results = chunks.flat();
        const failures = results.filter(result => result.status < 200 || result.status >= 500);
        const elapsed = results.map(result => result.elapsedMs);
        const byUrl = Object.fromEntries(urls.map(url => { const rows = results.filter(result => result.url === url); return [url, { requests: rows.length, failures: rows.filter(row => row.status < 200 || row.status >= 500).length, maxRequestMs: Math.max(...rows.map(row => row.elapsedMs)) }]; }));
        console.log(JSON.stringify({ urls, rounds, concurrency, totalRequests: results.length, totalElapsedMs: Date.now() - started, maxRequestMs: Math.max(...elapsed), failures: failures.length, byUrl, results }, null, 2));
        if (failures.length) process.exitCode = 1;
    }).catch(error => { console.error(error.message); process.exitCode = 1; });
}
