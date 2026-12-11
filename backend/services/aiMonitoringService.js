const Company = require('../models/company');
const User = require('../models/User');
const AIConfig = require('../models/AIConfig');
const AIInsight = require('../models/AIInsight');
const AIActivity = require('../models/AIActivity');
const AIReportDelivery = require('../models/AIReportDelivery');
const Notification = require('../models/Notification');
const Subscription = require('../models/Subscription');
const Branch = require('../models/Branch');
const { notifyUsers } = require('./notificationService');
const businessIntelligence = require('./businessIntelligenceService');
const { AI_SERVICE_KEYS } = require('./ai/planServiceCatalog');

function isoWeekKey(value) {
    const date = new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
    date.setUTCDate(date.getUTCDate() + 4 - (date.getUTCDay() || 7));
    const year = date.getUTCFullYear();
    const yearStart = new Date(Date.UTC(year, 0, 1));
    const week = Math.ceil((((date - yearStart) / 86400000) + 1) / 7);
    return `${year}-W${String(week).padStart(2, '0')}`;
}

async function runScheduledReports() {
    const configs = await AIConfig.find({ enabled: true, automation: true }).lean();
    let generated = 0;
    const now = new Date();
    const day = now.getUTCDay();
    for (const config of configs) {
        const schedules = config.reportSchedules || {};
        const scheduleHour = Number.isInteger(config.reportScheduleHourUtc) ? config.reportScheduleHourUtc : 6;
        if (now.getUTCHours() !== scheduleHour) continue;
        const weeklyDay = Number.isInteger(config.weeklyReportDayUtc) ? config.weeklyReportDayUtc : 1;
        const monthlyDay = Number.isInteger(config.monthlyReportDayUtc) ? config.monthlyReportDayUtc : 1;
        const frequencies = [];
        if (schedules.monthly && now.getUTCDate() === monthlyDay) frequencies.push('monthly');
        if (schedules.weekly && day === weeklyDay) frequencies.push('weekly');
        if (schedules.daily) frequencies.push('daily');
        if (!frequencies.length) continue;
        const employer = await User.findOne({ company: config.company, role: 'employer', isActive: true }).select('_id company role').lean();
        if (!employer) continue;
        for (const frequency of frequencies) {
        const periodKey = frequency === 'monthly' ? `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}` : frequency === 'weekly' ? isoWeekKey(now) : now.toISOString().slice(0, 10);
        const duplicate = await AIActivity.exists({ company: config.company, action: 'scheduled_management_report', 'metadata.periodKey': periodKey });
        if (duplicate) continue;
        try {
            const assessment = await require('./ai/generalManagerCore').getAssessment({ user: employer, branch: null }, config, { days: frequency === 'monthly' ? 31 : frequency === 'weekly' ? 7 : 1 });
            const delivery = config.reportDelivery || { inApp: true, email: false, whatsapp: false };
            const report = assessment.classifications || {};
            const calculations = report.calculatedStatistics || {};
            const facts = report.verifiedFacts || {};
            const predictions = report.predictions || null;
            const recommendations = (report.recommendations || []).slice(0, 10);
            const anomalies = (report.unverifiedAnomalies || []).slice(0, 10);
            const summaryParts = [
                `${frequency[0].toUpperCase()}${frequency.slice(1)} management report for ${periodKey}.`,
                calculations.revenue !== undefined ? `Confirmed revenue: ${calculations.revenue}.` : null,
                calculations.grossProfit !== undefined ? `Recorded gross profit: ${calculations.grossProfit}.` : null,
                calculations.approvedOperatingExpenses !== undefined ? `Approved operating expenses: ${calculations.approvedOperatingExpenses}.` : null,
                calculations.confirmedPurchaseSpend !== undefined ? `Confirmed purchase spend: ${calculations.confirmedPurchaseSpend}.` : null,
                facts.lowStockItems !== undefined ? `Low-stock items: ${facts.lowStockItems}; out of stock: ${facts.outOfStockItems}.` : null,
                anomalies.length ? `Review signals: ${anomalies.map(item => item.title).join('; ')}.` : 'No unverified anomaly signals were generated.'
            ].filter(Boolean);
            const activity = await AIActivity.create({ company: config.company, action: 'scheduled_management_report', status: 'completed', source: 'deterministic', resultSummary: summaryParts.join(' ').slice(0, 1900), metadata: { frequency, periodKey, generatedAt: now, assessmentPeriod: assessment.period, report: { verifiedFacts: facts, calculatedStatistics: calculations, predictions, recommendations, unverifiedAnomalies: anomalies }, delivery: { inApp: delivery.inApp !== false, email: !!delivery.email, whatsapp: !!delivery.whatsapp, emailRecipients: delivery.emailRecipients || [], externalDelivery: 'pending_provider_configuration' } } });
            const deliveryRows = [];
            if (delivery.inApp !== false) deliveryRows.push({ channel: 'in_app', recipient: String(employer._id) });
            if (delivery.email) for (const recipient of delivery.emailRecipients || []) deliveryRows.push({ channel: 'email', recipient: String(recipient).slice(0, 200) });
            if (delivery.whatsapp) deliveryRows.push({ channel: 'whatsapp', recipient: '' });
            if (deliveryRows.length) await AIReportDelivery.bulkWrite(deliveryRows.map(row => ({ updateOne: { filter: { company: config.company, frequency, periodKey, channel: row.channel, recipient: row.recipient }, update: { $setOnInsert: { company: config.company, activity: activity._id, frequency, periodKey, channel: row.channel, recipient: row.recipient, status: row.channel === 'in_app' ? 'queued' : 'awaiting_provider' } }, upsert: true } })));
            generated++;
        } catch (error) {
            await AIActivity.create({ company: config.company, action: 'scheduled_management_report', status: 'failed', source: 'deterministic', resultSummary: String(error.message || 'Report generation failed').slice(0, 2000), metadata: { frequency, periodKey } });
        }
        }
    }
    return { generated };
}

async function processReportDeliveries() {
    const queued = await AIReportDelivery.find({ status: 'queued', channel: 'in_app' }).sort({ createdAt: 1 }).limit(100).lean();
    let sent = 0; let failed = 0;
    for (const delivery of queued) {
        try {
            const activity = delivery.activity ? await AIActivity.findById(delivery.activity).select('resultSummary').lean() : null;
            await notifyUsers({ company: delivery.company, userIds: [delivery.recipient], type: 'ai_report', title: 'Scheduled management report', message: activity?.resultSummary || 'A scheduled management report is ready.', page: 'ai', entityType: 'AIReportDelivery', entityId: delivery._id });
            await AIReportDelivery.updateOne({ _id: delivery._id, status: 'queued' }, { $set: { status: 'sent', sentAt: new Date() } }); sent++;
        } catch (error) { await AIReportDelivery.updateOne({ _id: delivery._id, status: 'queued' }, { $set: { status: 'failed', error: String(error.message || 'In-app delivery failed').slice(0, 1000) } }); failed++; }
    }
    return { queued: queued.length, sent, failed };
}

async function runScheduledMonitoring() {
    const configs = await AIConfig.find({ enabled: true, automation: true }).lean();
    let checked = 0; let alerts = 0; let escalated = 0;
    for (const config of configs) {
        const company = await Company.findOne({ _id: config.company, isActive: true }).select('_id').lean();
        if (!company) continue;
        const subscription = await Subscription.findOne({ company: company._id, status: { $in: ['active', 'trial', 'grace_period'] } }).populate('plan', 'features aiServices').lean();
        const features = subscription?.plan?.features || [];
        const expiry = subscription?.status === 'trial' ? subscription.trialEndsAt : subscription?.expiresAt;
        const subscriptionActive = ['active', 'trial', 'grace_period'].includes(subscription?.status) && (!expiry || new Date(expiry) > new Date());
        const licensedServices = subscription?.plan?.aiServices;
        if (!subscriptionActive || !features.includes('ai_general_manager') || (Array.isArray(licensedServices) && !licensedServices.includes('automation_alerts'))) continue;
        const employer = await User.findOne({ company: company._id, role: 'employer', isActive: true }).sort({ createdAt: 1 }).select('_id role company').lean();
        if (!employer) continue;
        const req = { user: employer, branch: null };
        const end = new Date(); const start = new Date(end.getTime() - 30 * 86400000);
        const snapshot = await businessIntelligence.getSnapshot(req, { start, end });
        const findings = await businessIntelligence.getFindings(req, snapshot, config.thresholds);
        checked++;
        const activeCompanyAlertTitles = findings.filter(item => ['critical', 'high'].includes(item.priority)).map(item => item.title);
        await AIInsight.updateMany({ company: company._id, branch: null, generatedBy: 'deterministic', priority: { $in: ['critical', 'high'] }, status: { $in: ['open', 'acknowledged'] }, title: { $nin: activeCompanyAlertTitles } }, { $set: { status: 'resolved', updatedAt: new Date() } });
        for (const finding of findings.filter(item => ['critical', 'high'].includes(item.priority))) {
            const insight = await AIInsight.findOneAndUpdate(
                { company: company._id, branch: null, title: finding.title, status: { $in: ['open', 'acknowledged'] } },
                { $set: { ...finding, company: company._id, branch: null, period: { start, end }, generatedBy: 'deterministic', updatedAt: new Date() }, $setOnInsert: { status: 'open' } },
                { new: true, upsert: true, setDefaultsOnInsert: true }
            );
            if (insight.status !== 'acknowledged') {
                const alreadyNotified = await Notification.exists({ company: company._id, entityType: 'AIInsight', entityId: insight._id, recipient: employer._id, type: 'ai_alert' });
                if (!alreadyNotified) { await notifyUsers({ company: company._id, userIds: [employer._id], type: 'ai_alert', title: finding.title, message: finding.summary, page: 'ai', entityType: 'AIInsight', entityId: insight._id }); alerts++; }
            }
        }
        if (config.managerAccess) {
            const branches = await Branch.find({ company: company._id, isActive: true }).select('_id name code').lean();
            for (const branch of branches) {
                const managers = await User.find({ company: company._id, branch: branch._id, role: 'employee', isActive: true, activeRoles: 'manager' }).select('_id').lean();
                if (!managers.length) continue;
                const branchReq = { user: { ...employer, role: 'employer' }, branch: branch._id };
                const branchSnapshot = await businessIntelligence.getSnapshot(branchReq, { start, end });
                const branchFindings = await businessIntelligence.getFindings(branchReq, branchSnapshot, config.thresholds);
                checked++;
                const branchStockFindings = branchFindings.filter(item => item.title === 'Products are out of stock' || item.title === 'Low-stock items require attention');
                const activeBranchAlertTitles = branchStockFindings.map(item => item.title);
                await AIInsight.updateMany({ company: company._id, branch: branch._id, generatedBy: 'deterministic', title: { $in: ['Products are out of stock', 'Low-stock items require attention'], $nin: activeBranchAlertTitles }, status: { $in: ['open', 'acknowledged'] } }, { $set: { status: 'resolved', updatedAt: new Date() } });
                for (const finding of branchStockFindings) {
                    const insight = await AIInsight.findOneAndUpdate(
                        { company: company._id, branch: branch._id, title: finding.title, status: { $in: ['open', 'acknowledged'] } },
                        { $set: { ...finding, company: company._id, branch: branch._id, period: { start, end }, generatedBy: 'deterministic', updatedAt: new Date() }, $setOnInsert: { status: 'open' } },
                        { new: true, upsert: true, setDefaultsOnInsert: true }
                    );
                    if (insight.status !== 'acknowledged') {
                        const alreadyNotified = await Notification.exists({ company: company._id, entityType: 'AIInsight', entityId: insight._id, recipient: { $in: managers.map(manager => manager._id) }, type: 'ai_alert' });
                        if (!alreadyNotified) {
                            await notifyUsers({ company: company._id, userIds: managers.map(manager => manager._id), type: 'ai_alert', title: finding.title, message: finding.summary, page: 'ai', entityType: 'AIInsight', entityId: insight._id });
                            alerts++;
                        }
                        const escalationHours = Math.max(1, Math.min(720, Number(config.alertEscalationHours) || 24));
                        const overdue = insight.createdAt && Date.now() - new Date(insight.createdAt).getTime() >= escalationHours * 60 * 60 * 1000;
                        if (['critical', 'high'].includes(finding.priority) && overdue) {
                            const alreadyEscalated = await Notification.exists({ company: company._id, entityType: 'AIInsight', entityId: insight._id, recipient: employer._id, type: 'ai_alert' });
                            if (!alreadyEscalated) {
                                const branchLabel = branch.name || branch.code || String(branch._id);
                                await notifyUsers({ company: company._id, userIds: [employer._id], type: 'ai_alert', title: `Escalated: ${finding.title}`, message: `This high-priority alert for ${branchLabel} has remained unacknowledged for at least ${escalationHours} hour(s). ${finding.summary}`, page: 'ai', entityType: 'AIInsight', entityId: insight._id });
                                await AIActivity.create({ company: company._id, actor: null, action: 'alert_escalated', status: 'completed', source: 'deterministic', metadata: { insightId: insight._id, branch: branch._id, escalationHours } });
                                alerts++; escalated++;
                            }
                        }
                    }
                }
            }
        }
        await AIActivity.create({ company: company._id, actor: null, action: 'scheduled_monitoring', status: 'completed', source: 'deterministic', resultSummary: `Checked ${findings.length} finding(s)` });
    }
    return { checked, alerts, escalated };
}

module.exports = { runScheduledMonitoring, runScheduledReports, processReportDeliveries };
