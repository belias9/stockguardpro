const PlatformPayment = require('../models/PlatformPayment');
const Subscription = require('../models/Subscription');
const PlatformAuditLog = require('../models/PlatformAuditLog');

async function writeAudit(req, fields) {
    await PlatformAuditLog.create({
        actor: req.platformAdmin?._id || null,
        actorRole: req.platformAdmin?.role || 'system',
        ipAddress: req.ip || null,
        ...fields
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
            { $set: { status: 'rejected', rejectionReason: rejectionReason.slice(0, 500), verifiedBy: req.platformAdmin._id, verifiedAt: new Date() } },
            { new: true, runValidators: true }
        );
        if (!reviewed) throw Object.assign(new Error('This platform payment has already been reviewed'), { status: 409 });
        await writeAudit(req, {
            action: 'PLATFORM_PAYMENT_REJECTED', targetType: 'platform_payment', targetId: String(reviewed._id),
            company: reviewed.company, metadata: { status: reviewed.status, currency: reviewed.currency, reason: reviewed.rejectionReason }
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

    const expected = subscription.plan.prices?.[payment.currency]?.[subscription.billingCycle];
    if (expected !== null && expected !== undefined && Number(expected) !== Number(payment.amount)) {
        throw Object.assign(new Error('Payment amount does not match the configured plan price'), { status: 400 });
    }

    const reviewed = await PlatformPayment.findOneAndUpdate(
        { _id: payment._id, status: 'pending' },
        { $set: { status: 'verified', verifiedBy: req.platformAdmin._id, verifiedAt: new Date(), rejectionReason: null } },
        { new: true, runValidators: true }
    );
    if (!reviewed) throw Object.assign(new Error('This platform payment has already been reviewed'), { status: 409 });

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
    await writeAudit(req, {
        action: 'PLATFORM_PAYMENT_VERIFIED', targetType: 'platform_payment', targetId: String(reviewed._id),
        company: reviewed.company, metadata: {
            status: reviewed.status, currency: reviewed.currency, amount: reviewed.amount,
            subscriptionId: String(subscription._id), plan: subscription.plan.key, billingCycle: subscription.billingCycle
        }
    });
    return { payment: reviewed, subscription };
}

module.exports = { reviewPlatformPayment, writeAudit };
