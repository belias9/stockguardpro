const PlatformPayment = require('../models/PlatformPayment');
const Subscription = require('../models/Subscription');
const PlatformAuditLog = require('../models/PlatformAuditLog');
const PlatformSubscriptionHistory = require('../models/PlatformSubscriptionHistory');
const { syncPlanFeaturesToCompanies } = require('./subscriptionFeatureService');

async function writeAudit(req, fields) {
    await PlatformAuditLog.create({
        actor: req.platformAdmin?._id || null,
        actorRole: req.platformAdmin?.role || 'system',
        ipAddress: req.ip || null,
        ...fields
    });
}

async function snapshotSubscription(req, subscription, action, reason = null) {
    const plan = subscription.plan && typeof subscription.plan === 'object' ? subscription.plan : null;
    return PlatformSubscriptionHistory.create({
        company: subscription.company,
        subscription: subscription._id,
        plan: plan?._id || (plan ? null : subscription.plan) || null,
        planName: plan?.name || '',
        status: subscription.status,
        billingCycle: subscription.billingCycle,
        currency: subscription.currency,
        startsAt: subscription.startedAt || subscription.trialStartedAt || null,
        expiresAt: subscription.expiresAt || subscription.trialEndsAt || null,
        actor: req.platformAdmin?._id || null,
        reason: reason ? String(reason).trim().slice(0, 500) : null,
        action
    });
}

function addBillingPeriod(date, cycle) {
    const result = new Date(date);
    if (cycle === 'annual') result.setFullYear(result.getFullYear() + 1);
    else result.setMonth(result.getMonth() + 1);
    return result;
}

async function reviewPlatformPayment(req, paymentId, decision, reason = '') {
    const payment = await PlatformPayment.findById(paymentId);
    if (!payment) throw Object.assign(new Error('Platform payment not found'), { status: 404 });
    if (payment.status !== 'pending') throw Object.assign(new Error('Only pending platform payments can be reviewed'), { status: 409 });

    if (decision === 'reject') {
        const rejectionReason = String(reason || '').trim();
        if (!rejectionReason) throw Object.assign(new Error('A rejection reason is required'), { status: 400 });
        const reviewed = await PlatformPayment.findOneAndUpdate(
            { _id: payment._id, status: 'pending' },
            { $set: { status: 'rejected', rejectionReason: rejectionReason.slice(0, 500), verifiedBy: req.platformAdmin?._id || null, verifiedAt: new Date() } },
            { new: true, runValidators: true }
        );
        if (!reviewed) throw Object.assign(new Error('This platform payment has already been reviewed'), { status: 409 });
        await writeAudit(req, {
            action: 'PLATFORM_PAYMENT_REJECTED', targetType: 'platform_payment', targetId: String(reviewed._id),
            company: reviewed.company, reason: reviewed.rejectionReason, metadata: { status: reviewed.status, currency: reviewed.currency }
        });
        return { payment: reviewed, subscription: null };
    }

    const subscription = await Subscription.findOne({ _id: payment.subscription, company: payment.company }).populate('plan');
    if (!subscription) throw Object.assign(new Error('The payment subscription does not match its company'), { status: 409 });
    if (payment.currency !== subscription.currency) throw Object.assign(new Error('Payment currency does not match the subscription currency'), { status: 400 });
    if (subscription.status === 'cancelled' || subscription.status === 'suspended') {
        throw Object.assign(new Error('Cannot activate a cancelled or suspended subscription'), { status: 409 });
    }
    if (!subscription.plan) throw Object.assign(new Error('Subscription plan is unavailable'), { status: 409 });

    const selectedPlan = payment.requestedPlan ? await require('../models/SubscriptionPlan').findOne({ _id: payment.requestedPlan, active: true }) : subscription.plan;
    if (!selectedPlan) throw Object.assign(new Error('Requested subscription plan is unavailable'), { status: 409 });
    const billingCycle = payment.billingCycle || subscription.billingCycle;
    const expected = selectedPlan.prices?.[payment.currency]?.[billingCycle];
    if (expected !== null && expected !== undefined && Number(expected) !== Number(payment.amount)) {
        throw Object.assign(new Error('Payment amount does not match the configured plan price'), { status: 400 });
    }

    const reviewed = await PlatformPayment.findOneAndUpdate(
        { _id: payment._id, status: 'pending' },
        { $set: { status: 'verified', verifiedBy: req.platformAdmin?._id || null, verifiedAt: new Date(), rejectionReason: null } },
        { new: true, runValidators: true }
    );
    if (!reviewed) throw Object.assign(new Error('This platform payment has already been reviewed'), { status: 409 });

    subscription.plan = selectedPlan._id;
    subscription.billingCycle = billingCycle;
    subscription.status = 'active';
    subscription.startedAt = subscription.startedAt || new Date();
    subscription.expiresAt = addBillingPeriod(new Date(), subscription.billingCycle);
    subscription.accessPolicy = 'full';

    try {
        await subscription.save();
    } catch (error) {
        // Keep the request retryable if activating the subscription did not persist.
        await PlatformPayment.updateOne(
            { _id: reviewed._id, status: 'verified', verifiedAt: reviewed.verifiedAt },
            { $set: { status: 'pending', verifiedBy: null, verifiedAt: null, rejectionReason: null } }
        );
        throw error;
    }
    if (selectedPlan._id) await syncPlanFeaturesToCompanies(selectedPlan._id, selectedPlan.features, selectedPlan.aiServices);
    await writeAudit(req, {
        action: 'PLATFORM_PAYMENT_VERIFIED', targetType: 'platform_payment', targetId: String(reviewed._id),
        company: reviewed.company, metadata: {
            status: reviewed.status, currency: reviewed.currency, amount: reviewed.amount,
            subscriptionId: String(subscription._id), plan: selectedPlan.key, billingCycle
        }
    });
    await snapshotSubscription(req, subscription, 'PAYMENT_VERIFIED', `Platform payment ${reviewed.reference} verified`);
    return { payment: reviewed, subscription };
}

module.exports = { reviewPlatformPayment, writeAudit, snapshotSubscription };
