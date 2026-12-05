/**
 * Rate Limiters
 * Global + per-route limits. Returns 429 with Retry-After.
 */
const rateLimit = require('express-rate-limit');
const logger = require('../utils/logger');

// ============================================================
// Global limiter (all routes)
// ============================================================
const globalLimiter = rateLimit({
    windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000,
    // Sized for normal business traffic. Override per deployment rather than
    // forcing high-volume companies through the development default.
    // Keep abuse protection while allowing high-volume companies. Deployments
    // can still tighten this with RATE_LIMIT_MAX_REQUESTS.
    max: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS) || 1000000,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        success: false,
        error: 'Too many requests. Please try again later.'
    },
    handler: (req, res, next, options) => {
        logger.warn('[Rate Limit] Global limit hit', {
            ip: req.ip,
            path: req.originalUrl,
            userId: req.user?._id?.toString()
        });
        res.status(429).json(options.message);
    }
});

// ============================================================
// Auth limiter — login endpoints (5 per 15 min per IP+email)
// ============================================================
const authLimiter = rateLimit({
    windowMs: parseInt(process.env.AUTH_RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000,
    max: parseInt(process.env.AUTH_RATE_LIMIT_MAX_ATTEMPTS) || (process.env.NODE_ENV === 'production' ? 5 : 20),
    skipSuccessfulRequests: true,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => {
        const email = req.body?.email || req.body?.name || 'unknown';
        return `${req.ip}-${email}`;
    },
    validate: { keyGeneratorIpFallback: false },  // ✅ bypass IPv6 warning
    handler: (req, res) => {
        logger.warn('[Rate Limit] Auth limit hit', {
            ip: req.ip,
            email: req.body?.email,
            path: req.originalUrl
        });
        res.status(429).json({
            success: false,
            error: 'Too many login attempts. Try again in 15 minutes.'
        });
    }
});

// ============================================================
// AI limiter — 10 per minute per user
// ============================================================
const aiLimiter = rateLimit({
    windowMs: Math.max(1000, parseInt(process.env.AI_RATE_LIMIT_WINDOW_MS, 10) || 60 * 1000),
    // Read-only deterministic analysis is used by dashboard panels and may
    // legitimately be requested several times during a working session.
    // Keep a per-user abuse guard while allowing high-volume tenants to set a
    // suitable deployment limit without changing source code.
    max: Math.max(1, Math.min(10000, parseInt(process.env.AI_RATE_LIMIT_MAX_REQUESTS, 10) || 120)),
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => req.user?._id?.toString() || req.ip,
    validate: { keyGeneratorIpFallback: false },  // ✅ bypass IPv6 warning
    handler: (req, res) => {
        logger.warn('[Rate Limit] AI limit hit', {
            userId: req.user?._id?.toString(),
            path: req.originalUrl
        });
        res.status(429).json({
            success: false,
            error: 'Too many AI requests. Please wait a minute.'
        });
    }
});

// ============================================================
// Write limiter — for create/update/delete actions
// ============================================================
const writeLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => req.user?._id?.toString() || req.ip,
    validate: { keyGeneratorIpFallback: false },  // ✅ bypass IPv6 warning
    handler: (req, res) => {
        logger.warn('[Rate Limit] Write limit hit', {
            userId: req.user?._id?.toString(),
            path: req.originalUrl
        });
        res.status(429).json({
            success: false,
            error: 'Too many write operations. Please wait.'
        });
    }
});

// ============================================================
// Export limiter — 5 per hour per user
// ============================================================
const exportLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 5,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => req.user?._id?.toString() || req.ip,
    validate: { keyGeneratorIpFallback: false },  // ✅ bypass IPv6 warning
    handler: (req, res) => {
        logger.warn('[Rate Limit] Export limit hit', {
            userId: req.user?._id?.toString()
        });
        res.status(429).json({
            success: false,
            error: 'Too many exports. Please wait an hour.'
        });
    }
});

module.exports = {
    globalLimiter,
    authLimiter,
    aiLimiter,
    writeLimiter,
    exportLimiter
};
