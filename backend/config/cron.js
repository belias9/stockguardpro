/**
 * Cron Jobs
 * Runs daily automated tasks.
 */
const cron = require('node-cron');
const logger = require('../utils/logger');
const { spawn } = require('child_process');
const { features: runtimeFeatures } = require('./featureAvailability');

function startCronJobs() {
    if (process.env.BACKUP_SCHEDULE_ENABLED === 'true') {
        cron.schedule(process.env.BACKUP_CRON || '0 3 * * *', () => {
            const child = spawn(process.execPath, [require('path').resolve(__dirname, '../scripts/backup.js')], { env: process.env, windowsHide: true });
            child.stdout.on('data', data => logger.info('[Cron] Backup', { output: String(data).trim() }));
            child.stderr.on('data', data => logger.error('[Cron] Backup failed', { output: String(data).trim() }));
            child.on('close', code => { if (code !== 0) logger.error('[Cron] Backup exited with non-zero status', { code }); });
        });
        logger.info('[Cron] Scheduled database backups enabled', { schedule: process.env.BACKUP_CRON || '0 3 * * *' });
    }
    // Auto-mark absent employees at 23:59
    cron.schedule('59 23 * * *', async () => {
        try {
            logger.info('[Cron] Running attendance auto-mark');
            const attendanceService = require('../services/attendanceService');
            const result = await attendanceService.autoMarkAbsent();
            logger.info('[Cron] Auto-marked', result);
        } catch (err) {
            logger.error('[Cron] Auto-mark failed:', err.message);
        }
    });

    // Generate salaries on 1st of month at 00:00
    cron.schedule('0 0 1 * *', async () => {
        try {
            logger.info('[Cron] Auto-generating salaries');
            const now = new Date();
            const prevMonth = now.getMonth() === 0 ? 12 : now.getMonth();
            const prevYear = now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear();
            // Actual generation needs employer context — skip auto-generation, only notify
            logger.info(`[Cron] Reminder: Generate salaries for ${prevYear}-${prevMonth}`);
        } catch (err) {
            logger.error('[Cron] Salary reminder failed:', err.message);
        }
    });

    cron.schedule('* * * * *', async () => {
        try {
            const result = await require('../services/endOfDayService').generateDueReports();
            if (result.generated) logger.info('[Cron] End-of-day reports generated', result);
        } catch (err) { logger.error('[Cron] End-of-day report generation failed:', err.message); }
    });

    cron.schedule('15 2 * * *', async () => {
        try {
            const result = await require('../services/archiveService').runScheduledArchive();
            logger.info('[Cron] Archive eligibility run completed', { companies: result.length });
        } catch (err) { logger.error('[Cron] Archive run failed:', err.message); }
    });

    cron.schedule('30 3 * * *', async () => {
        try {
            const result = await require('../services/locationLifecycleService').purgeDeletedLocations(30);
            if (result.removedBranches || result.removedWarehouses) logger.info('[Cron] Purged deleted locations after retention period', result);
        } catch (err) { logger.error('[Cron] Deleted location purge failed:', err.message); }
    });

    cron.schedule('*/15 * * * *', async () => {
        try {
            const released = await require('../services/preRecordService').releaseStaleConfirmations();
            if (released) logger.warn('[Cron] Released stale purchase confirmations for safe retry', { released });
        } catch (err) { logger.error('[Cron] Stale purchase confirmation recovery failed:', err.message); }
    });

    if (runtimeFeatures.ai) {
        cron.schedule('0 * * * *', async () => {
            try {
                const result = await require('../services/aiMonitoringService').runScheduledReports();
                if (result.generated) logger.info('[Cron] Scheduled AI management reports generated', result);
            } catch (err) { logger.error('[Cron] Scheduled AI reports failed:', err.message); }
        });

        cron.schedule('*/5 * * * *', async () => {
            try { const result = await require('../services/aiMonitoringService').processReportDeliveries(); if (result.sent || result.failed) logger.info('[Cron] AI report deliveries processed', result); }
            catch (err) { logger.error('[Cron] AI report delivery processing failed:', err.message); }
        });

        cron.schedule('*/5 * * * *', async () => {
            try {
                const result = await require('../services/aiAnalysisQueueService').processPending();
                if (result.processed) logger.info('[Cron] Queued AI explanations processed', result);
            } catch (err) { logger.error('[Cron] Queued AI analysis failed:', err.message); }
        });
    }

    cron.schedule('*/5 * * * *', async () => {
        try { await require('../services/healthHistoryService').recordSnapshot(); }
        catch (err) { logger.error('[Cron] Health history snapshot failed:', err.message); }
    });

    if (runtimeFeatures.ai) {
        cron.schedule('*/15 * * * *', async () => {
            try {
                const result = await require('../services/aiMonitoringService').runScheduledMonitoring();
                if (result.checked) logger.info('[Cron] AI monitoring completed', result);
            } catch (err) { logger.error('[Cron] AI monitoring failed:', err.message); }
        });
    }

    logger.info('[Cron] Jobs started');
}

module.exports = { startCronJobs };
