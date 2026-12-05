const AIAnalysisQueue = require('../models/AIAnalysisQueue');
const AIActivity = require('../models/AIActivity');
const aiService = require('./aiService');
const logger = require('../utils/logger');

async function enqueue({ company, requestedBy, question, snapshot }) {
    const normalizedQuestion = String(question).trim().slice(0, 500);
    const idempotencyKey = `${String(company)}:${String(requestedBy)}:${normalizedQuestion}`;
    const existing = await AIAnalysisQueue.findOne({ idempotencyKey, status: { $in: ['pending', 'processing'] } });
    if (existing) return existing;
    return AIAnalysisQueue.create({ company, requestedBy, question: normalizedQuestion, snapshot, idempotencyKey, nextAttemptAt: new Date() });
}

async function processPending(limit = 20) {
    if (!aiService.isConfigured()) return { processed: 0, skipped: true, reason: 'provider_not_configured' };
    const now = new Date();
    await AIAnalysisQueue.updateMany({ status: 'processing', lockedAt: { $lt: new Date(now.getTime() - 15 * 60 * 1000) } }, { $set: { status: 'pending', lockedAt: null, nextAttemptAt: now } });
    let completed = 0; let failed = 0;
    for (let i = 0; i < Math.min(Number(limit) || 20, 100); i++) {
        const row = await AIAnalysisQueue.findOneAndUpdate({ status: 'pending', attempts: { $lt: 5 }, nextAttemptAt: { $lte: new Date() } }, { $set: { status: 'processing', lockedAt: new Date(), lastAttemptAt: new Date() }, $inc: { attempts: 1 } }, { new: true, sort: { createdAt: 1 } });
        if (!row) break;
        try {
            const result = await aiService.explainBusinessQuestion({ user: { company: row.company } }, row.question, row.snapshot);
            if (!result.available) throw new Error(result.message || 'Provider unavailable');
            row.status = 'completed'; row.result = result; row.processedAt = new Date(); row.lockedAt = null; row.error = ''; await row.save();
            await AIActivity.create({ company: row.company, actor: row.requestedBy, action: 'queued_ai_explanation_completed', status: 'completed', source: 'openai', resultSummary: 'Queued provider explanation completed', metadata: { queueId: row._id } });
            completed++;
        } catch (err) {
            row.status = row.attempts >= 5 ? 'failed' : 'pending'; row.lockedAt = null; row.nextAttemptAt = new Date(Date.now() + Math.min(60, 2 ** row.attempts) * 60 * 1000); row.error = String(err.message || 'Provider failure').slice(0, 1000); await row.save(); failed++;
            logger.warn('[AI] Queued analysis attempt failed', { queueId: row._id, error: err.message });
        }
    }
    return { processed: completed + failed, completed, failed };
}

async function listForCompany(company, requestedBy, limit = 50) {
    return AIAnalysisQueue.find({ company, ...(requestedBy ? { requestedBy } : {}) }).sort({ createdAt: -1 }).limit(Math.min(Number(limit) || 50, 100)).select('-snapshot').lean();
}

module.exports = { enqueue, processPending, listForCompany };
